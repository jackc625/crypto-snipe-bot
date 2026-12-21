---
phase: 27-domain-restructure-runtime-seams
plan: 28
subsystem: submission
tags: [mev, flashbots, bloxroute, passthrough, break-up, nonce-lock, census]

requires:
  - phase: 27-27
    provides: "NonceLockScope.held (D-42), the settleUnderLock and submitWithReconciliation break-ups, the .steps fence and signer-set pattern"
provides:
  - "FlashbotsMevStrategy.sendTransaction, signAndSubmit, PassthroughMevStrategy.sendTransaction, signAndSettle, BloxrouteMevStrategy.sendTransaction and settleOpenNonce each at most 120 code lines"
  - "fenced flashbots.steps.ts, passthrough.steps.ts and bloxroute.steps.ts, all three in the R-SIGN signer set"
  - "every src/submission module at most 400 code lines"
affects: [27-29, 27-30, 27-31, 27-32, 27-34, W4 gate]

actuals:
  tokens: 36574
  tasks: 3
  commits: 6
plan_head_before: 9051895022e76f35d4830f461f77daefea009f2d
plan_head_after: 8619ae189a6a379dfbb7b9cbf2b1b79047d04e09

tech-stack:
  added: []
  patterns:
    - "One per-call state object per strategy send (FlashbotsRun, PassthroughRun, BloxrouteRun, OpenNonceCancel), built once by an awaited open* helper or a single literal"
    - "A signing helper takes the signer (wallet) as its own parameter, never from the state object, so the census can key the lock to the signer"
    - "An already-awaited closure becomes a one-line delegate (raceUntilCannotLand, decideTakeover) so its await is not counted as a new helper call"

key-files:
  created:
    - src/submission/mev/flashbots.steps.ts
    - src/submission/mev/passthrough.steps.ts
    - src/submission/mev/bloxroute.steps.ts
  modified:
    - src/submission/mev/flashbots.ts
    - src/submission/mev/passthrough.ts
    - src/submission/mev/bloxroute.ts
    - scripts/signing-census-signers.json

key-decisions:
  - "D-42 applied to the strategies: only cancelOpenNonce takes NonceLockHeld (after settleOpenNonce's own lock check). The three sendTransaction methods and their nested functions have no lock check and run without a lock in direct test calls, so their signing helpers take no token; the census proves them locked"
  - "Signing helpers receive the wallet as a separate parameter: a wallet destructured from the state object made the census read SIG-071 unknown (caught before commit)"
  - "submit and signAndSubmit / signAndSettle / signAndRelay stay in place, so the census still follows submit through submitWithReconciliation"

patterns-established:
  - "Strategy break-up: open<Strategy>Run(...) for the per-send reads, fenced step helpers for each phase of an attempt, the submit closure and the retry recursion left in the method"

requirements-completed: [STRUCT-06, STRUCT-02]

coverage:
  - id: D1
    description: "The six MEV functions are at most 120 code lines and the three strategy modules at most 400"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node scripts/check-sizes.ts --functions and --files (no src/submission entry)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every break-up keeps its awaits (judge) and every signing site stays locked (census 17, 0 unknown)"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-28 (6 judged, 0 failed); npm run check:census"
        status: pass
    human_judgment: false
  - id: D3
    description: "The strategies' 27-24 pins and direct tests pass unchanged after every commit"
    requirement: STRUCT-06
    verification:
      - kind: integration
        ref: "test/realpath/characterization/{flashbots,passthrough,bloxroute}Strategy.test.ts; test/unit/mevStrategies; test/integration/mevStrategies.test.ts"
        status: pass
    human_judgment: false

duration: 23min
completed: 2026-12-18
status: complete
---

# Phase 27 Plan 28: MEV strategy break-ups Summary

**The three MEV strategies are in small fenced steps: Flashbots sendTransaction 311 -> 97 code lines (signAndSubmit 184 -> 23), passthrough 216 -> 78 (signAndSettle 155 -> 17), bloXroute sendTransaction 190 -> 79 and settleOpenNonce 143 -> 42. Each strategy has a per-call state object and a fenced .steps module in the signer set. Every await count balances, the census still reads 17 sites with none unknown, and every pin passes unchanged.**

## Performance

- **Duration:** about 23 min
- **Started:** 2026-12-18T05:00:06Z
- **Completed:** 2026-12-18T05:23:11Z
- **Tasks:** 3
- **Files modified:** 7 (3 created)

## Accomplishments

- All six functions are gone from `node scripts/check-sizes.ts --functions`. Functions over 120 in src/: 17 -> 11. Files over 400: 4 -> 3, none in src/submission (bloxroute.ts 405 -> 174).
- Sizes in code lines, before -> after:

| Function / module | Before | After |
|---|---|---|
| FlashbotsMevStrategy.sendTransaction | 311 | 97 |
| signAndSubmit (nested) | 184 | 23 |
| PassthroughMevStrategy.sendTransaction | 216 | 78 |
| signAndSettle (nested) | 155 | 17 |
| BloxrouteMevStrategy.sendTransaction | 190 | 79 |
| BloxrouteMevStrategy.settleOpenNonce | 143 | 42 |
| flashbots.ts | 364 | 142 |
| flashbots.steps.ts | (new) | 373 |
| passthrough.ts | 261 | 108 |
| passthrough.steps.ts | (new) | 210 |
| bloxroute.ts | 405 | 174 |
| bloxroute.steps.ts | (new) | 346 |

## Helpers, modules and the token (D-42)

**src/submission/mev/flashbots.steps.ts** (fenced; signer set). It imports the split piece flashbotsBundle.ts (D-41).
- State: `FlashbotsRun` (txRequest, provider, broadcast, chain, relayUrl, authSigner, flashbotsProvider, chainId, market, gasCeilingWei, baseFeeWei, maxFeeBaseWei, cfg, feeInputs). `BundleTarget` (targetBlock, lastTargetBlock, lastTargetPlannedAt, waitUntilCannotLand) is one attempt's targets.
- `openFlashbotsRun`: the per-send reads, in their original order (relay provider, chain id, fee market, gas ceiling, L1 exit fee, fee data, balance), plus the reconcile config.
- Signing helpers. Each takes the wallet as its own parameter:
  - `signAttemptBundle`: signBundle (SIG-063) and the write-ahead hooks.
  - `sendAttemptBundle`: sendBundle (SIG-064), plus the relay-timeout return.
  - `fanOutAttemptBundle`: the rawSendBundle fan-out (SIG-065).
- Other helpers:
  - `attemptBundleTx`: build and bid, with the `takeoverBid` closure moved verbatim.
  - `simulateAttemptBundle`.
  - `acceptSentBundle`: the refusal check, the hash guard and the handle write. It is synchronous.
  - `decideAttemptBundle`: the head wait and reconcileInclusion.
  - `logBundleStats`.
  - `raceTakeoverBundle`, with `priorHashMined` nested. `raceUntilCannotLand` stays in the method as a one-line delegate.
- **No token.** See Deviation 1.

**src/submission/mev/passthrough.steps.ts** (fenced; signer set)
- Moved by the split commit: `log`, and `broadcastMayHaveLanded`, which is no longer exported once the break-up uses it only inside steps.
- State: `PassthroughRun` (txRequest, provider, broadcast, chain, chainId, market, gasCeilingWei, gasCeilingKnob, baseFeeWei, maxFeeBaseWei), built as one literal in sendTransaction.
- `attemptSettleTx`: build and bid, with the `takeoverBid` closure.
- `simulateSettleTx`.
- `signAndBroadcast`: the wallet's signTransaction (SIG-067), the write-ahead hooks and the broadcast with its may-have-landed fallback.
- `settleSent`: settleUnderLock and the NONCE_LOCK_PREEMPTED throw.
- `settledResult`: the synchronous mined / reverted / nonce-consumed outcome.
- The lost-race re-sign stays in signAndSettle, because it calls signAndSettle again.
- **No token.** See Deviation 1. settleUnderLock still takes its own scope token for its replacements.

**src/submission/mev/bloxroute.steps.ts** (fenced; signer set). It imports the split piece bloxrouteCancel.ts (D-41).
- State: `BloxrouteRun` (txRequest, provider, broadcast, chain, endpoint, authHeader, chainId, gasCeilingWei, gasCeilingKnob, baseFeeWei, cfg, feeInputs, relayed). The shared mutable `relayed` list lives in the state now, created with its JSDoc in `openBloxrouteRun`. `OpenNonceCancel` (chain, wallet, provider, broadcast, leg, nonce, last, atNonce) serves the cancel.
- `openBloxrouteRun`.
- `relayGasPrice`, with the `takeoverGasPrice` closure.
- `signForRelay`: build, the wallet's signTransaction (SIG-062), onSigned, the simulate and the takeover record.
- `relaySignedTx`: the bsc_private_tx call.
- `decideTakeoverAttempt`. `decideTakeover` stays in the method as a one-line delegate.
- **Takes NonceLockHeld:** `cancelOpenNonce(open, held, wallet, sent)` runs settleUnderLock with replaceAtOnce, which signs the 0-value cancel. settleOpenNonce's lock check keeps its one `currentNonceLockScope` call and now names the result (`const scope = ...; if (scope === null) { ...return undefined; }`). The token is `scope.held`, taken right after that check. The path with no lock returns exactly as before.
- **No token:** `cancelOutcome` only reads, logs, alerts, updates the handle and starts the read-only inclusion re-check.

## Task Commits

1. **Task 1 (tracer), break up signAndSubmit:** `1108e86` (refactor)
2. **Task 1, break up FlashbotsMevStrategy.sendTransaction:** `c8990cd` (refactor)
3. **Task 2, split:** `3747170` (split). passthrough's `log` and `broadcastMayHaveLanded` moved verbatim before the break-up.
4. **Task 2, break up signAndSettle / PassthroughMevStrategy.sendTransaction:** `59c6741` (refactor)
5. **Task 3, break up BloxrouteMevStrategy.sendTransaction:** `cbbbfb8` (refactor)
6. **Task 3, break up BloxrouteMevStrategy.settleOpenNonce:** `8619ae1` (refactor)

Task 3's split step was not needed: after the break-ups, every strategy module is under 400.

## Judge await-count lines (D-04), one per break-up commit

| Commit | Await-count line | Result |
|---|---|---|
| 1108e86 | `break-up src/submission/mev/flashbots.ts#FlashbotsMevStrategy.sendTransaction: awaits before=23 after=30 awaited-helper-calls=7` | PASS |
| c8990cd | `break-up src/submission/mev/flashbots.ts#FlashbotsMevStrategy.sendTransaction: awaits before=22 after=23 awaited-helper-calls=1` | PASS |
| 3747170 | split rule (no await count) | PASS |
| 59c6741 | `break-up src/submission/mev/passthrough.ts#PassthroughMevStrategy.sendTransaction: awaits before=13 after=17 awaited-helper-calls=4` | PASS |
| cbbbfb8 | `break-up src/submission/mev/bloxroute.ts#BloxrouteMevStrategy.sendTransaction: awaits before=17 after=20 awaited-helper-calls=3` | PASS |
| 8619ae1 | `break-up src/submission/mev/bloxroute.ts#BloxrouteMevStrategy.settleOpenNonce: awaits before=1 after=2 awaited-helper-calls=1` | PASS |

The awaited helper calls in each commit, which are the only awaits added:
- 1108e86: attemptBundleTx, signAttemptBundle, simulateAttemptBundle, sendAttemptBundle, fanOutAttemptBundle, decideAttemptBundle, logBundleStats.
- c8990cd: openFlashbotsRun.
- 59c6741: attemptSettleTx, simulateSettleTx, signAndBroadcast, settleSent.
- cbbbfb8: openBloxrouteRun, signForRelay, relaySignedTx.
- 8619ae1: cancelOpenNonce.

No other await was added or removed.

`node scripts/check-restructure-commit.ts --plan 27-28`: **6 commits judged, 0 failed.**

## Gates run per commit (D-02)

Every commit ran typecheck, check:vi-mock, check:deps, check:census, format:check and the judge. Each also ran its function's AC16 pins and the direct tests (test/unit/mevStrategies and test/integration/mevStrategies.test.ts).

| Commit | Direct tests | Pins (unchanged) |
|---|---|---|
| 1108e86 | 10 files, 97 tests pass | flashbotsStrategy.test.ts: 22 pass |
| c8990cd | 10 files, 97 tests pass | flashbotsStrategy.test.ts: 22 pass |
| 3747170 | 10 files, 97 tests pass | passthroughStrategy.test.ts: 14 pass |
| 59c6741 | 10 files, 97 tests pass | passthroughStrategy.test.ts: 14 pass |
| cbbbfb8 | 10 files, 97 tests pass | bloxrouteStrategy.test.ts: 20 pass |
| 8619ae1 | 10 files, 97 tests pass | bloxrouteStrategy.test.ts: 20 pass |

- Census after the last commit: **17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17, 0 problems**.
  - SIG-062 sits in signForRelay, SIG-063/064/065 in signAttemptBundle / sendAttemptBundle / fanOutAttemptBundle, and SIG-067 in signAndBroadcast. All are `locked`.
  - SIG-071 (settleUnderLock's replacement) is `locked` through both settleSent and cancelOpenNonce.
- check:deps reported 0 violations after every commit, including R-PRIVATE-SNIPE, the steps fence, R-FRAGMENT (D-41) and r-sign-signer-internals.
- Once at plan end:
  - `npm run knip` exited 0 with no findings.
  - `npm run check:cycles` found no dependency violations (280 modules, 1398 dependencies).
  - `npm run format:check` passed.
- No test was edited (`git diff 90518950..HEAD -- test/` is empty), and none of the 7 D-38 invariant files changed.
- The tracer gate after Task 1 re-ran only the plan-wide judge (2 judged, 0 failed). Every other part of its `<verify>` had already run on that exact commit (D-02, as in 27-27).
- ESLint (report-only until Phase 31) shows the same pre-existing findings as before, moved with their code: 7 for flashbots, 7 for passthrough and 23 for bloxroute, counted over each module and its steps file together against the module at the parent commit.

## Decisions Made

- D-42 is applied as described above. Only `cancelOpenNonce` takes the token.
- Signing helpers take the wallet as a separate parameter. The census keys the lock by re-expressing the signer through parameters, and it cannot follow a wallet destructured from a state object.
- Awaited closures stay closures (the 27-27 lesson): `raceUntilCannotLand` and `decideTakeover` are one-line delegates that return their helper's promise. `priorHashMined` is nested in `raceTakeoverBundle`.
- The submit closures and the nested attempt functions stay in their methods, so the census still follows `submit` through `submitWithReconciliation` (lesson 3).

## Deviations from Plan

### Auto-fixed Issues and plan-text choices

**1. [Ruling D-42] The sendTransaction signing helpers take no NonceLockHeld**
- **Found during:** Task 1 (before the first edit).
- **Issue:** must_haves say the helpers take the token. D-42 narrows this to the helpers that use the lock, taken "right after today's own lock checks". None of the three sendTransaction methods (or signAndSubmit, signAndSettle, signAndRelay) has a lock check. They also run with no lock in direct test calls: test/integration/mevStrategies.test.ts and test/unit/mevStrategies. So a signing helper could get a token only through a new throw on the no-lock path or a cast, and D-42 rules out both. The 27-27 precedent is `replaceStuck`, which the no-lock path reaches and which takes no token.
- **Fix:** signAttemptBundle, sendAttemptBundle, fanOutAttemptBundle, signAndBroadcast, settleSent and signForRelay are fenced but take no token. The census proves their lock: every one is `locked`, transitively through the caller's withNonceLock. settleOpenNonce has a lock check, so its cancel helper does take the token.
- **Verification:** census 17 sites, 15 locked, 0 unknown. All pins pass.

**2. [Record correction] Commit 1108e86's message says "6 awaited helper calls"**
- The judge measured 7, and its line in the table above is the authoritative count; the message missed `logBundleStats`.
- The commit was not rewritten, because a reset is allowed only after a judge FAIL and the judge passed.

**3. [Plan-text choice] One break-up commit for passthrough**
- Breaking up signAndSettle already brought PassthroughMevStrategy.sendTransaction to 78 code lines, under 120. No second commit was needed, so its setup stays inline in the method.
- A `split(27-28):` commit (3747170) first moved `log` and `broadcastMayHaveLanded` verbatim, so the break-up commit moved no existing module-level function between files (lesson 1).

**4. [Plan-text choice, D-36] Where the signer set lives**
- The binding text says to add each steps module to the signer set "in .dependency-cruiser.cjs as 27-27 did". 27-27 actually edited `scripts/signing-census-signers.json`, which both the census and `.dependency-cruiser.cjs` read.
- flashbots.steps.ts, passthrough.steps.ts and bloxroute.steps.ts each joined that list in the break-up commit that moved a signing call into them. `.dependency-cruiser.cjs` needed no change.

**5. [Plan-text choice] bloXroute's `relayed` list is in the state object**
- It is the shared mutable state between relaySignedTx (which pushes and pops) and settleOpenNonce (which reads). Following Pattern 3, it lives in `BloxrouteRun`, declared with its JSDoc in `openBloxrouteRun`.
- settleOpenNonce's signature is unchanged and receives `run.relayed`.

---

**Total deviations:** 1 ruling applied as it reads, 1 record correction and 3 plan-text choices, each taken toward the matching ruling.
**Impact on plan:** none on behavior. No await was added or removed beyond the awaited helper calls. Bundle and relay payloads are byte-for-byte the same code. Every pin passes unchanged.

## Issues Encountered

- **SIG-071 census read, fixed before commit 8619ae1.** The first draft of `cancelOpenNonce` destructured `wallet` from the `OpenNonceCancel` state, and `check:census` read SIG-071 `unknown` ("wallet is local to cancelOpenNonce"). The fix passes the wallet on its own, after which the census reads 15 locked and 0 unknown. This is the census doing its job (RESEARCH Pitfall 14).
- No judge failure, no red test, no new suspected capital bug.
- The NAC-2 items were not touched:
  - F27-BUY-001 lives in deliberateBuy.ts, which this plan did not change. bloXroute's cancel path moved verbatim.
  - The MEV_CONFIRM_WINDOW_MS vs MEV_BUY_TARGET_BLOCKS hypothesis: the confirm-window and target-block code moved unchanged.
  - The ethers 250 ms cache hypotheses: no test timing changed.

## Known Stubs

None.

## Next Phase Readiness

- The submission layer meets both size limits, and every signing site there is still locked.
- 11 functions over 120 remain: fullSellLocked, deliberateBuyBody, executePartialSell, snipeNewV3Pool, executePublicFallbackSell, snipeNewPair, executePublicFallbackSellV3, decideIntent, pollExitStrategy, decideExitAttempt and recordAttemptFromChain.
- 3 files are over 400: fullSell.ts, deliberateBuy.ts and partialSell.ts.
- For 27-29..27-32: a signing helper must take its signer as a separate parameter, or the census reads the site unknown.

## Self-Check: PASSED

- Files: flashbots.steps.ts, passthrough.steps.ts and bloxroute.steps.ts exist. flashbots.ts, passthrough.ts, bloxroute.ts and signing-census-signers.json are changed.
- Commits are ancestors of HEAD: 1108e86, c8990cd, 3747170, 59c6741, cbbbfb8 and 8619ae1.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*
