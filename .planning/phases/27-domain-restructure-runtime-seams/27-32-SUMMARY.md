---
phase: 27-domain-restructure-runtime-seams
plan: 32
subsystem: execution
status: complete
tags: [execution, deliberate-buy, snipe, buy-intents, break-up, money-path, steps-fence, nonce-token, r-private-snipe]

requires:
  - phase: 27-23
    provides: "27-MONEY-PATH.md rows 4, 8, 10 and 16 (D-39): the deliberate buy takes the nonce token inside its two withNonceLock bodies, the rest is fence only"
  - phase: 27-24
    provides: "the AC-16 characterization pins of deliberateBuyBody, snipeNewV3Pool, snipeNewPair and decideIntent"
  - phase: 27-14
    provides: "the snipe-no-public-buy-leg reachable rule (until now aimed at the whole deliberate-buy module) and the R-SIGN signer list"
provides:
  - "deliberateBuyBody at 86 code lines (was 431); private-side steps in deliberateBuy.steps.ts, the public leg in deliberateBuy.steps.publicleg.ts"
  - "snipeNewPair at 94 (was 243), snipeNewV3Pool at 105 (was 281), decideIntent at 81 (was 177), each with a fenced .steps module"
  - "snipe-no-public-buy-leg aimed at src/execution/deliberateBuy.steps.publicleg.ts and shown failing once on a fixture"
  - "SIG-013 in the public-leg module, still locked; census 17 sites, 0 unknown"
  - "No function in src/ over 120 code lines and no file over 400 (check-sizes: 0 and 0)"
affects: [27-33, 27-34]

actuals:
  tokens: 45336
  tasks: 3
  commits: 9
plan_head_before: 0d78be665577981d6d7e98a316eae60a0eeff7f1
plan_head_after: 6f6144cae67600422d1db325d51fd8bade425e5e

tech-stack:
  added: []
  patterns:
    - "A withNonceLock body becomes a step that takes the op's own token: `(held) => step(held, ctx, call, ...)`, returned as the op returned, never awaited inside a new async wrapper"
    - "A contract that a step calls is passed as its own parameter, never read from the per-call state object: the census reads the contract's ABI through parameters, not through a destructured field (a field made getAmountsOut a tx-signing site with unknown lock)"
    - "A `let` the try sets and the catch reads (insertedTradeId, submittedHash, intent) becomes a mutable field of the per-call state object"
    - "A nullable decision step: `const decided = await step(...); if (decided !== undefined) return decided;` (undefined = fall through, null = fail closed)"

key-files:
  created:
    - src/execution/deliberateBuy.steps.ts
    - src/execution/deliberateBuy.steps.publicleg.ts
    - src/execution/snipeV2.steps.ts
    - src/execution/snipeV3.steps.ts
    - src/execution/intents.steps.ts
  modified:
    - src/execution/deliberateBuy.ts
    - src/execution/snipeV2.ts
    - src/execution/snipeV3.ts
    - src/execution/intents.ts
    - .dependency-cruiser.cjs
    - scripts/signing-census-signers.json
    - test/unit/timerBan.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "The public-leg module is deliberateBuy.steps.publicleg.ts, not deliberateBuy.steps.publicLeg.ts: the approved D-36 fence (FENCE_IMPORTER and the steps-fence pathNot) accepts only a lower-case <part>, so the camelCase name would have been a forbidden edge from deliberateBuy.ts. The fence rule stays unchanged"
  - "Only the two withNonceLock bodies take the NonceLockHeld token (privateLegUnderLock, signPublicLeg), per D-39; every other step of the four functions is fence only; the late-inclusion handlers stay fence only"
  - "snipe-no-public-buy-leg now targets only the public-leg module; any path to deliberateBuy.ts still reaches it, so the old coverage is kept"
  - "The timerBan D-33 recognizer accepts a flag held on the function's own parameter (s.retryingOwed); the guard in retryOwed was read first and is real and complete"
  - "No src/execution/ split was needed: after the break-ups the largest execution module is 303 code lines"

patterns-established:
  - "Lock-bound step: `withNonceLock(chain, wallet, (held) => step(held, ...), opts)`"
  - "Contracts as step parameters (census ABI tracing)"

requirements-completed: [STRUCT-06, STRUCT-05, STRUCT-02]

duration: 30min
completed: 2026-12-18
---

# Phase 27 Plan 32: Buy-side money-path break-ups and the public-leg module Summary

**The deliberate buy, both snipe handlers and the buy-intent decision are each under 120 code lines with fenced steps; the deliberate buy's public leg (SIG-013, still locked) lives in its own module, and the snipe rule now targets exactly that module.**

## Performance

- **Duration:** about 30 min
- **Started:** 2026-12-18T07:33Z (approx.)
- **Completed:** 2026-12-18T08:00Z
- **Tasks:** 3 of 3, plus the recorded red-test fix first
- **Files modified:** 13 (5 created)

## Red test fixed first (deferred-items.md "From 27-31")

- `test/unit/timerBan.test.ts`, case "every repeating registration whose callback runs async work has an in-flight guard (the D-33 shape)", red since 27-26's `b7511cc8`.
- I read both files before changing anything. `src/infra/providers/wsBackfill.ts` `retryOwed(s, gen)`: its first statement returns early on `s.reconnectBackfilling || s.retryingOwed || !s.readHead`, then sets `s.retryingOwed = true` before the async work, and clears it to `false` in the `finally`. The guard is real and complete, so this was a false positive in the test tool and the bot code was not touched.
- Fix (test only, `844454a8`): `flagKey` also accepts `p.flag` where `p` is one of the function's own parameters. Every other rule is unchanged: the first statement must return early on a condition naming the flag, the flag must be set to true afterwards, and a later try's `finally` must set it to false. A parameter flag without the finally-clear is still refused. The test has no table of bad cases, so none was added. Result: 5/5 green. The header comment says that a parameter's field now counts as a flag.
- `deferred-items.md` entry marked resolved in the existing style (`cd60ce67`).

## Functions and modules (code lines, check-sizes)

| Function | Before | After | Module before → after |
|---|---|---|---|
| `deliberateBuyBody` (deliberateBuy.ts) | 431 | 86 | deliberateBuy.ts 461 → 109 |
| `snipeNewPair` (snipeV2.ts) | 243 | 94 | snipeV2.ts 289 → 124 |
| `snipeNewV3Pool` (snipeV3.ts) | 281 | 105 | snipeV3.ts 328 → 147 |
| `decideIntent` (intents.ts) | 177 | 81 | intents.ts 251 → 148 |

New modules: deliberateBuy.steps.ts 228, deliberateBuy.steps.publicleg.ts 284, snipeV2.steps.ts 216, snipeV3.steps.ts 258, intents.steps.ts 116. The largest src/execution/ module is now intentArm.ts at 303 (unchanged), so no split was needed.

Final totals: `node scripts/check-sizes.ts --functions` → `255 files scanned, 0 functions over 120 code lines`; `--files` → `255 files scanned, 0 files over 400 code lines`.

## Helpers, tokens and per-call state

**deliberateBuy.steps.ts** (importable only by deliberateBuy.ts and its other .steps module). Per-call state `DeliberateBuyCall`: targetToken, amountInWei, dex, run, authorization, path, deliberateSlippagePct, heldBalanceBefore, privDeadline, pairAddress, and the mutable `hookDeadline` (it was the local `let hookDeadline`; the private builder and the public leg still move it). The router is not in the state object; see the deviations.

| Helper | Token | What |
|---|---|---|
| `deliberateBaseline` | fence | (0b) held-balance snapshot |
| `privateLegFloor` | fence | (1) private quote and floor; throws DeliberateBuyRefused |
| `deliberateIntentHook` | fence | builds the intent hook and its takeover alert (sync) |
| `privateLegUnderLock` | **NonceLockHeld** (private op's own parameter) | intent row, signing-time re-check, risk hand-over, escalatePrivateBuy |
| `reconcilePrivateLeg` | fence | (2) reconcile the last signed private hash; landed hash / null / undefined (fall through); its late-inclusion handler stays fence only |
| `privateLegChainTruth` | fence | (2b) balance delta and nonce check; false where the body returned null |

**deliberateBuy.steps.publicleg.ts** (the D-19 public-leg module; SIG-013 lives here)

| Helper | Token | What |
|---|---|---|
| `deliberatePublicLeg` | fence | (2c) live affordability re-check, pinned nonce (F27-BUY-001's code, unchanged), gas cap, submit log and alert, the locked send, record and arm, late-inclusion re-check (fence only, after the lock) |
| `publicLegFloor` | fence | guarded public quote and its floor |
| `signPublicLeg` | **NonceLockHeld** (public op's own parameter) | signing-time re-check, fee overrides, populate, `signTransaction` (SIG-013), intent hook, broadcast, settleUnderLock |
| `publicLegLanded` | fence | settle outcome: throws, null (nonce-consumed), or the mined hash, nonce and receipt |

Local types: `PublicLegSend` (minOut, deadline, publicGasLimit, pinnedNonce, privateHashesAtNonce), `PublicLegSettled` (outcome, nonce).

**snipeV2.steps.ts**, all fence only. Per-call state `SnipeV2Run`: targetToken, pairAddress, symbol, safeEvidence, intent, finality, and the mutable insertedTradeId and submittedHash. Helpers: `honeypotGateV2`, `safetyBankV2`, `snipeFloorV2` (router as parameter), `recordAndArmSnipeV2`, `settleSnipeV2Error`.

**snipeV3.steps.ts**, all fence only. Per-call state `SnipeV3Run`: targetToken, poolAddress, feeTier, symbol, safeEvidence, finality, and the mutable intent, insertedTradeId and submittedHash. Helpers: `liquidityGateV3`, `honeypotGateV3` (includes the taxed-token refusal), `safetyBankV3`, `snipeFloorV3`, `v3SwapCallData` (sync), `recordAndArmSnipeV3`, `settleSnipeV3Error`.

**intents.steps.ts**, all fence only. No state object: the signed hashes go in as one `{ hashes, takeovers, cancels }` argument. Helpers: `receiptDecision` (the three receipt loops, returning the decision or null) and `windowDecision` (the unused-nonce window tail). The used-nonce branch stays in decideIntent, which keeps the module-level scan cursors it reads.

In the snipe handlers, everything before the first await stays inline and in order: the wrapped-native skip, the dedup, "New pair/V3 pool detected", the risk reservation (D-13), then the gates, CP1 and CP2, the affordability gate, the write-ahead intent and `submitBuyTx`. That keeps the order test/realpath/ordering/sameBlock.test.ts pins (it runs at the W4 gate).

## Commits and the D-04 await count

| Commit | Judge | Await-count line |
|---|---|---|
| `844454a8` test(27-32): timerBan D-33 recognizer | PASS none | — |
| `cd60ce67` docs(27-32): deferred entry resolved | PASS none | — |
| `6bc18da9` refactor: deliberateBuyBody private side | PASS break-up | `break-up src/execution/deliberateBuy.ts#deliberateBuyBody: awaits before=34 after=38 awaited-helper-calls=4` |
| `bd30d908` refactor: deliberateBuyBody public leg | PASS break-up | `break-up src/execution/deliberateBuy.ts#deliberateBuyBody: awaits before=28 after=30 awaited-helper-calls=2` |
| `91996b19` refactor: snipe-no-public-buy-leg re-pointed | PASS none | — |
| `598e07af` refactor: snipeNewPair | PASS break-up | `break-up src/execution/snipeV2.ts#snipeNewPair: awaits before=19 after=24 awaited-helper-calls=5` |
| `37cf9559` refactor: snipeNewV3Pool | PASS break-up | `break-up src/execution/snipeV3.ts#snipeNewV3Pool: awaits before=22 after=28 awaited-helper-calls=6` |
| `e6858ba2` refactor: decideIntent | PASS break-up | `break-up src/execution/intents.ts#decideIntent: awaits before=11 after=13 awaited-helper-calls=2` |
| `6f6144ca` chore(27-32): signer list indentation restored | PASS none | — |

For every break-up commit, after − before equals the number of awaited helper calls. Steps that are returned (`privateLegUnderLock`, `signPublicLeg` inside their ops, `deliberatePublicLeg`) and the synchronous ones (`deliberateIntentHook`, `v3SwapCallData`) add no await.

`node scripts/check-restructure-commit.ts --plan 27-32`: **9 commits judged, 0 failed**.

## Per-commit checks (D-02)

Before each code commit I ran typecheck, check:vi-mock, check:census, check:deps, format:check, the named tests and the function's pins. After each commit I ran the judge. Every run passed:

- deliberateBuyBody (both commits): `test/unit/bot` + `test/integration/pauseFlow.test.ts` (10 files, 59 tests); pins `test/realpath/characterization/deliberateBuyBody.test.ts` 24/24. Its F27-BUY-001 knownBug pin passed unchanged.
- Rule re-point: the static checks only (typecheck, vi-mock, census, deps 295 modules 0 violations, format). This commit changed only the config.
- snipeNewPair: `test/unit/bot` + `test/integration/v2HoneypotIntegration.test.ts` (10 files, 53 tests); pins `snipeNewPair.test.ts` 15/15.
- snipeNewV3Pool: `test/unit/bot` + `v3HoneypotIntegration.test.ts` + `v3LiquidityWait.test.ts` (11 files, 54 tests); pins `snipeNewV3Pool.test.ts` 18/18.
- decideIntent: `test/unit/bot` (9 files, 50 tests, incl. noDoubleBuyReconcile); pins `decideIntent.test.ts` 11/11.
- Signer-list re-indent: check:census and check:deps.

Tracer gate (Task 1): every part of Task 1's verify had run on the final Task 1 source (the rule commit changed only the config, and check:deps ran on it). The `--plan 27-32` judge then passed 5/5, so the plan expanded to Tasks 2 and 3 without a repeat test run.

No pin test was edited, and none of the 7 invariant files was touched (`git diff 0d78be66..HEAD` shows test/unit/timerBan.test.ts as the only test file).

## snipe-no-public-buy-leg shown failing once (D-19, AC-45)

The fixture tree was a temp directory holding the real `.dependency-cruiser.cjs`, the signer JSON it reads, a minimal tsconfig, and `src/execution/snipeV2.ts -> buyHelper.ts -> deliberateBuy.ts -> deliberateBuy.steps.publicleg.ts`. It was not committed and was removed after the run:

```
$ node scripts/check-deps.ts --root <tmp> --min-modules 1
snipe-no-public-buy-leg: src/execution/snipeV2.ts -> src/execution/deliberateBuy.steps.publicleg.ts
check-deps: 4 modules, 3 dependencies cruised, 1 violations
exit 1
```

Live tree after the re-point: `check-deps: 295 modules, 1551 dependencies cruised, 0 violations`. At plan end the count was 298 modules, 1579 dependencies, 0 violations.

## Census

After the last commit: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 53 by census`. SIG-013 is `src/execution/deliberateBuy.steps.publicleg.ts:266 signPublicLeg signer.signTransaction locked`. That is the same census row, still locked (D-36). The module is in `scripts/signing-census-signers.json`; deliberateBuy.ts stays listed, because the r-sign-signer-internals rule needs it as the importer of its `.steps` modules.

## End-of-plan checks

- `npm run knip`: exit 0, no findings.
- `npm run check:cycles`: `no dependency violations found (298 modules, 1579 dependencies cruised)`.
- `npm run format:check`: all files pass.
- `node scripts/check-restructure-commit.ts --plan 27-32`: 9 judged, 0 failed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Public-leg module name in lower case**
- **Found during:** Task 1, before any edit
- **Issue:** D-19 / 27-PLACEMENT.md and the binding ruling name `deliberateBuy.steps.publicLeg.ts`. The approved D-36 fence only accepts a lower-case `<part>` (`FENCE_IMPORTER` `steps\.[a-z]+\.ts`, the steps-fence pathNot `^$1/$2\.steps\.[a-z]+\.ts$`), so deliberateBuy.ts importing a camelCase module would have been a forbidden edge.
- **Fix:** I named it `deliberateBuy.steps.publicleg.ts`. That fits D-36's approved form, keeps the fence rule unchanged (also a binding ruling), and keeps D-19's substance: the module is importable only by the deliberate buy, and the snipe rule targets it.
- **Files:** src/execution/deliberateBuy.steps.publicleg.ts, .dependency-cruiser.cjs, scripts/signing-census-signers.json
- **Commit:** bd30d908, 91996b19

**2. [Rule 1 - Bug, caught by the census before commit] Router through the state object made a view call "unknown"**
- **Found during:** Task 1, the public-leg commit's gate
- **Issue:** with `router` destructured from `DeliberateBuyCall`, the census could not trace the contract's ABI (`runner unresolved ... BindingElement`). It counted `router.getAmountsOut` in publicLegFloor as a tx-signing site with unknown lock (18 sites, 1 unknown).
- **Fix:** `router` became its own parameter of deliberatePublicLeg, publicLegFloor and signPublicLeg, passed from the `new Contract(...)` in deliberateBuyBody, and it left `DeliberateBuyCall`. The census went back to 17 sites with 0 unknown and 53 excluded by census, the same as the plan base. The same rule was applied to the snipe floors (`snipeFloorV2` takes the router as a parameter).
- **Commit:** bd30d908 (fixed before committing)

**3. [Rule 1 - Own mistake] Signer list re-indented by prettier**
- **Found during:** final diff review
- **Issue:** I ran prettier on `scripts/signing-census-signers.json` while adding the entry in bd30d908, which changed its indentation from 2 to 4 spaces. This was a whitespace-only change outside the plan.
- **Fix:** I restored the original 2-space layout in a separate commit (no history rewrite). Against the plan base, the only change is the one added entry.
- **Commit:** 6f6144ca

### Plan-text notes
- Task 3's "split any src/execution/ module still over 400" had nothing to split: no execution module is over 400.
- The binding rulings name the fixture command `node scripts/check-deps.ts --root <tmp>`. The run added `--min-modules 1`, as 27-14 did, because the default floor of 100 would refuse a 4-module fixture before it reports the violation.

## Issues Encountered

None open. F27-BUY-001, the known open item for the 27-34 batch, was moved unchanged: the pinned-nonce lines are now in `deliberatePublicLeg`, and its knownBug pin passes as is. I found no new capital bug, so there was no D-STOP-THE-LINE.

## Known Stubs

None.

## Next Phase Readiness

- No function or file over its size limit is left in src/. 27-33 and 27-34 (findings batch, W4 gate) can proceed.
- The W4 gate's full suite runs the AUD-BUY real-path family and the ordering tests (sameBlock.test.ts) against these break-ups.

## Self-Check: PASSED

- Files: src/execution/deliberateBuy.steps.ts, deliberateBuy.steps.publicleg.ts, snipeV2.steps.ts, snipeV3.steps.ts and intents.steps.ts are all present.
- Commits: 844454a8, cd60ce67, 6bc18da9, bd30d908, 91996b19, 598e07af, 37cf9559, e6858ba2 and 6f6144ca are all ancestors of HEAD.
