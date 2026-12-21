---
phase: 27-domain-restructure-runtime-seams
plan: 30
subsystem: exit
tags: [exit, partial-sell, public-fallback, break-up, sell-lock, nonce-lock, money-path, steps-fence]

requires:
  - phase: 27-23
    provides: "SellLockHeld from tryAcquireSellLock and NonceLockHeld from withNonceLock (commit 2404abd2)"
  - phase: 27-24
    provides: "the AC-16 characterization pins of executePartialSell and both public fallbacks"
  - phase: 27-26
    provides: "D-41: a split piece's own .steps modules count as part of the split"
  - phase: 27-29
    provides: "sellHeldBalance, the fullSellLocked step that calls both public fallbacks with its SellLockHeld in scope"
provides:
  - "executePartialSell at 64 code lines (was 411), with its sell-lock token captured where it is taken"
  - "executePublicFallbackSell at 65 code lines (was 250) and executePublicFallbackSellV3 at 77 (was 224), both taking the caller's SellLockHeld"
  - "Five fenced modules: partialSell.steps.ts, partialSell.steps.sell.ts, partialSell.steps.record.ts, publicFallbackV2.steps.ts, publicFallbackV3.steps.ts"
  - "Every src/exit/ module at or under 400 code lines (partialSell.ts 454 to 78)"
affects: [27-31, 27-32, 27-33, 27-34]

actuals:
  tokens: 28789
  tasks: 3
  commits: 12
plan_head_before: ffcf69c9cbe9bef864984556b3c004e13af30b28
plan_head_after: 4cd2f407962bba6828471b68beff55bb7324b98a

tech-stack:
  added: []
  patterns:
    - "A withNonceLock body moves into a nonce-token helper by changing only the op: `(held) => helper(ctx, run, sellLock, held, ...)`. The helper's promise is returned, not awaited, so the await count is unchanged and the body still starts synchronously when the lock calls the op"
    - "A local that a builder closure reads live and a later step reassigns (the partial sell's floor) stays inside one step rather than becoming a run field with a placeholder value"
    - "A value made before the lock (deadline, floor, router, calldata builder) is passed to the body helper as a parameter, so it is still taken before the lock"

key-files:
  created:
    - src/exit/partialSell.steps.ts
    - src/exit/partialSell.steps.sell.ts
    - src/exit/partialSell.steps.record.ts
    - src/exit/publicFallbackV2.steps.ts
    - src/exit/publicFallbackV3.steps.ts
  modified:
    - src/exit/partialSell.ts
    - src/exit/publicFallbackV2.ts
    - src/exit/publicFallbackV3.ts
    - src/exit/fullSell.steps.fallback.ts
    - scripts/signing-census-signers.json

key-decisions:
  - "The public fallbacks' approval and swap bodies became nonce-token helpers (each takes SellLockHeld and the op's own NonceLockHeld); the partial sell's three nonce-lock bodies stayed inline in their sell-lock steps"
  - "executePartialSell's floor, approval and requote are one step (floorAndApprove), so the floor the sell builders read live stays one local: no placeholder floor, no cast, no new throw"
  - "The V2 and V3 approval and swap bodies are separate helpers, not merged (they differ, and merging awaited bodies breaks the D-04 count)"
  - "publicFallbackV2.steps.ts and publicFallbackV3.steps.ts joined the R-SIGN signer set (D-36); their five signing sites read locked (transitive)"

patterns-established:
  - "Nonce-token body helper: (held) => helper(...) as the withNonceLock op"

requirements-completed: [STRUCT-06, STRUCT-02]

coverage:
  - id: D1
    description: "executePartialSell broken up into fenced, token-bound steps with identical effects"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/executePartialSell.test.ts (27 tests, every break-up commit)"
        status: pass
      - kind: unit
        ref: "test/unit/exitEngine and test/unit/exitEngineSell.test.ts (117 tests, every commit)"
        status: pass
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-30 (12 judged, 0 failed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Both public fallback sells broken up with their floors and zero-floor refusals unchanged"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/publicFallbackV2.test.ts and publicFallbackV3.test.ts (31 tests, every fallback commit)"
        status: pass
      - kind: integration
        ref: "test/realpath/characterization/fullSellLocked.test.ts (on the signature and call-site commit)"
        status: pass
      - kind: other
        ref: "npm run check:census (17 sites, 15 locked, 0 unknown)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every src/exit/ module at or under 400 code lines, and the three functions at or under 120"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --files and --functions (no src/exit/ entry)"
        status: pass
    human_judgment: false

duration: 29min
completed: 2026-12-18
status: complete
---

# Phase 27 Plan 30: Partial Sell and Public Fallback Break-up Summary

**executePartialSell (411 to 64 code lines) and both public fallback sells (250 to 65, 224 to 77) are now ordered lists of fenced steps. Each step takes the sell-lock token, and each body helper inside a nonce lock also takes that lock's own token. The floors, the zero-floor refusals and the order of every request are unchanged, and every pin passes unchanged.**

## Performance

- **Duration:** 29 min
- **Started:** 2026-12-18T06:41:52Z
- **Completed:** 2026-12-18T07:11:18Z
- **Tasks:** 3 (Task 3 needed no commit)
- **Files modified:** 10 (5 created)

## Accomplishments

- executePartialSell keeps the SellLockHeld that `tryAcquireSellLock` already returned. It is captured at the same check: `if (!sellLock)` refuses exactly as `if (!tryAcquireSellLock(...))` did.
- The partial sell's closures now share one per-call state object, `PartialSellRun`.
- Each public fallback takes the caller's SellLockHeld as a new required parameter. Its only callers are the two calls in `sellHeldBalance` (fullSell.steps.fallback.ts). No test called either fallback directly, so no test changed.
- The fallbacks' approval and swap bodies (two per fallback) are helpers. Each takes both tokens, and the census reads its signing sites as locked.
- All three functions are gone from `check-sizes --functions`. No `src/exit/` module is over 400 lines.

## Sizes (code lines, `node scripts/check-sizes.ts --print`)

| | Before (ffcf69c9) | After |
|---|---|---|
| `executePartialSell` | 411 | 64 |
| `executePublicFallbackSell` | 250 | 65 |
| `executePublicFallbackSellV3` | 224 | 77 |
| `src/exit/partialSell.ts` | 454 | 78 |
| `src/exit/publicFallbackV2.ts` | 266 | 74 |
| `src/exit/publicFallbackV3.ts` | 240 | 86 |
| `src/exit/partialSell.steps.ts` | (new) | 199 |
| `src/exit/partialSell.steps.sell.ts` | (new) | 176 |
| `src/exit/partialSell.steps.record.ts` | (new) | 128 |
| `src/exit/publicFallbackV2.steps.ts` | (new) | 266 |
| `src/exit/publicFallbackV3.steps.ts` | (new) | 233 |

The largest new helper is `partialFinalityHandler` at 111 code lines. The others are `floorAndApprove` 100, `swapFallbackV2` 98, `approveFallbackV2` 75, `swapFallbackV3` 74, `recordPartial` 67, `openPublicFallbackV3Run` 65, `approveFallbackV3` 63, `openPublicFallbackV2Run` 62, `closeAfterPartial` 47, `openPartialSellRun` 44, `submitPartial` 41 and `partialSellAllowed` 18.

## Per-call state

**`PartialSellRun` (partialSell.steps.ts):**
- Read-only: dex, tokenAddress, feeTier, tiers, state, currentMultiple, ticket, ref, tierIndices, partialRowReady, partialRowSettled, yieldToAntiRug.
- Mutable shared values:
  - `yielded`, set in the nonce-lock bodies.
  - `partialRowId`, `partialRec` and `partialDeadlineSec`, read by the finality repair.
  - `partialClosePending` and `closeSaved`, set by the close step and read by the finality handler.
- Not in the run: ctx, the ERC-20 `token` Contract and the sell-lock token. Each is its own parameter (27-28 lesson 3).
- The floor (`partialFloor`) and `partialApproved` stay locals of `floorAndApprove` (see Deviation 2).

**`PublicFallbackV2Run` / `PublicFallbackV3Run` (the fallbacks' .steps modules):**
- Read-only: dex, tokenAddress, heldBalance, reason, ref, lockOpts, rec, sellSigned. V2 also has the swap `path`; V3 has the quote `position`.
- Moved verbatim and built by the run builder: the closures `floorFor`, `refuse` and `sent`.
- Mutable: `slippagePct`.
  - An anti-rug upgrade inside the swap body raises it.
  - The fallback alert in `sent` reads it live, and so does V3's `floorFor` default.
- Not in the run:
  - the router or SwapRouter02 Contract, V3's calldata builder, the ERC-20 `token`, the floor (`minOut`) and the deadline. All are made before the lock, as before, and passed as parameters.
  - V2's `const router` and V3's `swapRouter`/`swapData`/`deadline` stay in the main function, where they were.

## Helpers, modules and the tokens (D-39, D-42)

| Module | Helper | Tokens | What it holds |
|---|---|---|---|
| partialSell.steps.ts | `openPartialSellRun` | SellLockHeld | the state and `yieldToAntiRug`, built at the top of the call |
| partialSell.steps.ts | `partialFinalityHandler` | none (fence only) | onPartialFinality and its nested repairPartialAfterReorg. It runs at the confirmation depth, after both locks are released |
| partialSell.steps.sell.ts | `partialSellAllowed` | SellLockHeld | the closed-monitor skip (AUD-EXIT-023) and the unresolved-attempt skip (AUD-EXIT-017) |
| partialSell.steps.sell.ts | `floorAndApprove` | SellLockHeld | the unknown-DEX refusal, the promoted yields, the routine floor (AUD-EXIT-001), both approval bodies (inline, each in its own `withNonceLock`), the builders and the requote (AUD-EXIT-011, D-32) |
| partialSell.steps.sell.ts | `submitPartial` | SellLockHeld | the submitted log and alert, the exit attempt, the sell body (inline in its `withNonceLock`), the promoted yield, the deadline, the executed log |
| partialSell.steps.record.ts | `recordPartial` | SellLockHeld | the receipt decode, the partial_sell row, and both write paths: the intent path and the trade path |
| partialSell.steps.record.ts | `closeAfterPartial` | SellLockHeld | the balance-truth close (AUD-EXIT-040), the streak reset (AUD-EXIT-036), the confirmed alerts |
| publicFallbackV2.steps.ts | `openPublicFallbackV2Run` | SellLockHeld | the V2 state and its closures |
| publicFallbackV2.steps.ts | `approveFallbackV2` | SellLockHeld + NonceLockHeld | the approval body: takeover, direct or reset-first approval, settle |
| publicFallbackV2.steps.ts | `swapFallbackV2` | SellLockHeld + NonceLockHeld | the swap body: upgrade adoption, takeover send, capped fees, populate/sign/record/broadcast, settle with the anti-rug rebuild |
| publicFallbackV3.steps.ts | `openPublicFallbackV3Run` | SellLockHeld | the V3 state and its closures |
| publicFallbackV3.steps.ts | `approveFallbackV3` | SellLockHeld + NonceLockHeld | the V3 approval body |
| publicFallbackV3.steps.ts | `swapFallbackV3` | SellLockHeld + NonceLockHeld | the V3 swap body |

- Each nonce-token helper gets its NonceLockHeld as the op's own parameter: `(held) => approveFallbackV2(...)`. There is no lookup, no cast and no new throw.
- In each `withNonceLock` call, only the op changed: the call's place, its options and the code before it are as they were.
- The .steps modules are imported only by their own `<name>.ts` and by each other (check:deps steps-fence). Each module exports only what its caller imports, and knip is clean.
- `publicFallbackV2.steps.ts` and `publicFallbackV3.steps.ts` joined `scripts/signing-census-signers.json` (D-36). The other JSON lines are unchanged.

## Task Commits

1. **Task 1 (tracer): sell-lock token, state and finality handler:** `24d85da` (refactor)
2. **Task 1: entry guards:** `9322ec7` (refactor)
3. **Task 1: floor, approval and requote:** `b189efa` (refactor)
4. **Task 1: submit:** `7ee5089` (refactor)
5. **Task 1: sell record:** `c6dde6a` (refactor)
6. **Task 1: balance-truth close:** `ffff2a0` (refactor)
7. **Task 2: the fallbacks take the caller's sell-lock token:** `5df142e` (refactor, no trailer)
8. **Task 2: V2 state and approval body:** `3cd4a11` (refactor)
9. **Task 2: V2 swap body:** `e5bcf62` (refactor)
10. **Task 2: V3 state and approval body:** `47b9151` (refactor)
11. **Task 2: V3 swap body:** `5fde74f` (refactor)
12. **Lint findings the break-ups added:** `4cd2f40` (refactor, no trailer)
13. **Task 3:** no commit. Every exit module was already under 400 once Task 1 was done.

## Judge await-count lines (D-04), one per break-up commit

| Commit | Await-count line | Awaited helper call added | Result |
|---|---|---|---|
| 24d85da | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=27 after=27 awaited-helper-calls=0` | none (both factories are plain calls) | PASS |
| 9322ec7 | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=15 after=15 awaited-helper-calls=0` | none (partialSellAllowed is synchronous) | PASS |
| b189efa | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=15 after=16 awaited-helper-calls=1` | floorAndApprove | PASS |
| 7ee5089 | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=8 after=9 awaited-helper-calls=1` | submitPartial | PASS |
| c6dde6a | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=7 after=8 awaited-helper-calls=1` | recordPartial | PASS |
| ffff2a0 | `break-up src/exit/partialSell.ts#executePartialSell: awaits before=7 after=8 awaited-helper-calls=1` | closeAfterPartial | PASS |
| 5df142e | rule none (no trailer; signature and call sites) | none | PASS |
| 3cd4a11 | `break-up src/exit/publicFallbackV2.ts#executePublicFallbackSell: awaits before=28 after=28 awaited-helper-calls=0` | none (the op returns approveFallbackV2's promise) | PASS |
| e5bcf62 | `break-up src/exit/publicFallbackV2.ts#executePublicFallbackSell: awaits before=17 after=17 awaited-helper-calls=0` | none (the op returns swapFallbackV2's promise) | PASS |
| 47b9151 | `break-up src/exit/publicFallbackV3.ts#executePublicFallbackSellV3: awaits before=28 after=28 awaited-helper-calls=0` | none (the op returns approveFallbackV3's promise) | PASS |
| 5fde74f | `break-up src/exit/publicFallbackV3.ts#executePublicFallbackSellV3: awaits before=17 after=17 awaited-helper-calls=0` | none (the op returns swapFallbackV3's promise) | PASS |
| 4cd2f40 | rule none (no trailer; lint only) | none | PASS |

- In each commit message, the stated count of awaited helper calls matches the judge's count. No other await was added or removed.
- `node scripts/check-restructure-commit.ts --plan 27-30`: **12 commits judged, 0 failed.**

## Gates run per commit (D-02)

- **Static gates:** every commit ran typecheck, check:vi-mock, check:deps, check:census, format:check and the judge (`--rev HEAD`).
- **Tests:** every commit ran test/unit/exitEngine and test/unit/exitEngineSell.test.ts (16 files, 117 tests). The pins depended on the commit:
  - The partial-sell commits ran executePartialSell's pin, test/realpath/characterization/executePartialSell.test.ts (27 tests).
  - The fallback commits ran test/realpath/characterization/publicFallbackV2.test.ts and publicFallbackV3.test.ts (31 tests).
  - 5df142e, which changes the fallbacks' signature and call sites, also ran fullSellLocked's pin, test/realpath/characterization/fullSellLocked.test.ts (61 tests in total with the two fallback pins).
  - 3cd4a11: after a type-only edit (an unused `position` field was dropped from the V2 run), the V2 pin ran once more on the committed tree.
  - 4cd2f40 ran the three functions' pins (58 tests).
- **Results:** every run passed. No test file changed (`git diff ffcf69c9..HEAD -- test` is empty), and none of the 7 D-38 invariant files was touched.
- **Census after the last commit:** 17 transaction-signing sites: 15 locked, 2 unlocked (the two script sites), 0 unknown, 0 dead; floor 17; 0 problems. The five exit sites are all in the new steps modules and read `locked` (transitive):
  - `approveFallbackV2` ×2 (contract.approve)
  - `swapFallbackV2` (signer.signTransaction)
  - `approveFallbackV3` ×2 (contract.approve)
  - `swapFallbackV3` (signer.signTransaction)
- **End of plan (once):**
  - `npm run knip`: clean (exit 0).
  - `npm run check:cycles`: no violations (290 modules, 1502 dependencies).
  - `npm run format:check`: clean.
  - ESLint (report-only until Phase 31) on the changed exit files: at or below the ffcf69c9 count for every rule (Deviation 4).

## Decisions Made

- The fallbacks' nonce-lock bodies are nonce-token helpers, not inline code in a sell-lock step as in 27-29.
  - The swap body alone is about 100 lines, so it had to come out of the function.
  - As a helper it carries the NonceLockHeld proof that D-39 asks for, and its signing sites are still `locked`.
- The partial sell's three nonce-lock bodies (15 to 20 lines each) stayed inline in their sell-lock steps, as fullSellLocked's did. So no partial-sell helper needs NonceLockHeld.

## Deviations from Plan

### Auto-fixed Issues and plan-text choices

**1. [D-02 over the tracer gate] Tracer verify not re-run as a whole**
- The tracer's `<verify>` steps had just run on the exact committed tree of ffff2a0: typecheck, the gates, the direct tests and the pins. Running them again would be a repeat run, which D-02 forbids.
- The `--plan 27-30` judge (6 commits, 0 failed) and the acceptance check (`check-sizes --functions` lists no executePartialSell) were run before going on to Task 2. This is how 27-29 handled its tracer gate.

**2. [Ruling, Pattern 3 vs. no placeholder] The partial floor stays one local**
- **Issue:** the sell builders read `partialFloor` live through `() => partialFloor`, and the requote reassigns it after the approval. Two other designs were possible, and both were worse:
  - Splitting floor, approval and requote into separate helpers would need a run field with a placeholder: a `0n` floor, or a `null` that needs a cast or a new throw.
  - The other choice was a getter closure handed between steps.
- **Fix:** floor, approval and requote are one step (`floorAndApprove`, 100 code lines). The local and its closure are shared within one function, not across helpers, so the floor code is verbatim.
- **Verification:** judge PASS on b189efa; the partial-sell pin passes.

**3. [Plan text] The token threading had its own commit**
- 5df142e adds the required SellLockHeld parameter to both fallbacks and their two call sites. It carries no trailer, so the judge rule is none.
- That keeps each fallback break-up commit to one function. Per the ruling, fullSellLocked's pin ran on that commit.

**4. [Rule 1, lint] Lint findings the break-ups added, cleared in 4cd2f40**
- **Found:** at the end of Task 2, ESLint (report-only in this phase) on the changed files showed 6 findings that ffcf69c9 did not have:
  - three destructured names left unused in executePublicFallbackSell once the swap moved out;
  - V3's `let minOut`, no longer reassigned there;
  - the token-only `sellLock` as the last, unused parameter of `openPartialSellRun` and `partialSellAllowed`.
- **Fix:**
  - The unused names were dropped and `minOut` is now a `const`.
  - The token moved to right after `ctx` in those two signatures, as the fallback run builders already have it.
  - There is no inline disable and no exemption (NAC-4).
  - The judge rules did not allow a reset of the passed commits, so this is its own commit.
- **Verification:** the per-rule counts are now at or below ffcf69c9's. Rules that went down:
  - `no-unnecessary-condition` went 5 to 3;
  - `no-unnecessary-type-assertion` went 2 to 1, because the finally's `partialRec as ExitAttemptRecorder | null` cast became `run.partialRec`, which already has that type (24d85da).
- The three functions' pins pass and the judge rule is none, PASS.

**5. [Plan text] Task 3 needed no split**
- Each break-up wrote into new `.steps` modules, so partialSell.ts went from 454 to 78 lines during Task 1 and no module ever went over 400.
- No `split(27-30):` commit was needed, and no module-level function moved between files.

---

**Total deviations:** 1 gate choice (D-02), 1 design choice for the floor, 1 commit-layout choice, 1 lint fix and 1 empty task. Each choice followed the matching ruling and was the safer option.
**Impact on plan:** none on behavior.
- The order of RPC requests, DB writes and alerts is unchanged, and every signing call stays in the same `withNonceLock` scope.
- The floors and the zero-floor refusals are as pinned (V2 refuses a 0 floor like V3, D-250).
- No await was added or removed beyond the awaited helper calls.

## Issues Encountered

- **SAFE-02 rail `notifier-refused 2` in every unit run.** This is the same record that 27-29 diagnosed: reconciliation.ts's missed-end alert is refused under vitest, which is the rail's designed job.
  - It comes from code this plan does not touch.
  - The count was 2 in every per-commit run.
- **Prettier reformatted `scripts/signing-census-signers.json`** when it was passed to `prettier --write` in 3cd4a11's working tree. The file was restored before that commit, and only the one new line was added. format:check does not cover JSON, and the committed file differs from ffcf69c9 only by the two added module lines.
- **NAC-2:** the open stale-nonce item (27-34 batch) was moved unchanged with the V2 and V3 swap bodies, not fixed. That is the swap's nonce lookup possibly being answered from ethers' 250 ms cache after a very fast approval.
- **No new capital bug** (no D-STOP-THE-LINE) and no non-capital bug (no D-13 card) was found. deferred-items.md is unchanged.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- 30 of 35 plans done. 7 functions are still over 120 code lines:
  - deliberateBuyBody 431, snipeNewV3Pool 281, snipeNewPair 243 and decideIntent 177 (execution);
  - pollExitStrategy 158, decideExitAttempt 137 and recordAttemptFromChain 133 (exit).
- One file is still over 400: src/execution/deliberateBuy.ts at 461 (27-32's).
- Ready for 27-31.

## Self-Check: PASSED

- Created files exist: the five `.steps` modules.
- The 12 commits are on the branch: 24d85da, 9322ec7, b189efa, 7ee5089, c6dde6a, ffff2a0, 5df142e, 3cd4a11, e5bcf62, 47b9151, 5fde74f, 4cd2f40.
- The judge passes for `--plan 27-30`.
- `check-sizes --functions` lists none of the three functions, and `check-sizes --files` lists no `src/exit/` file.
