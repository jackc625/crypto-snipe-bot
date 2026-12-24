---
phase: 28-lint-zero-real-path-test-quality
plan: 06
subsystem: execution / app / detection / submission
status: complete
tags: [typing, contract-reads, QUAL-03]
requires: [28-05]
provides:
  - "every contract read in src/execution, src/app, src/detection and src/submission/privateApproval.ts typed through readContract with its D-06 role"
  - "buy-path router writes (public leg estimateGas/populateTransaction) and the private approval through getFunction('<name>')"
affects: [28-07, 28-08, 28-12, 28-39..28-42]
tech-stack:
  added: []
  patterns: ["readContract(ctx, { address, abi, fn, args, runner, role })", "a shared request object `{ address, abi, args: [], runner, role } as const` spread per fn for several no-argument reads"]
key-files:
  created: []
  modified:
    - src/execution/snipeV2.steps.ts
    - src/execution/snipeV3.steps.ts
    - src/execution/snipeV2.ts
    - src/execution/deliberateBuy.steps.ts
    - src/execution/deliberateBuy.steps.publicleg.ts
    - src/execution/deliberateBuy.ts
    - src/execution/deliberateRecord.ts
    - src/execution/armPosition.ts
    - src/execution/buyFinality.ts
    - src/execution/intentArm.ts
    - src/execution/intentCommon.ts
    - src/execution/intents.ts
    - src/app/resumeExit.ts
    - src/detection/alphaDrop.ts
    - src/submission/privateApproval.ts
decisions:
  - "snipeFloorV2 and privateLegFloor take the router address instead of the router Contract; the quote is read from ctx.wallet as the wallet-runner Contract did, so the eth_call is unchanged"
  - "The deliberate public leg's WR-03 quote guard calls Array.isArray through a local isList(v: unknown) so the typed readonly quote keeps its element type (Array.isArray narrows a readonly list to any[]); the check is the same"
  - "dexListener and httpPolling are left unchanged: they subscribe by event name and read the topic from the Interface, never through the filters index the plan expected, and compile under noUncheckedIndexedAccess as they are"
metrics:
  duration: 12min
  completed: 2026-12-22
actuals:
  tokens: 9000
  tasks: 3
  commits: 5
plan_head_before: acc123475d538da4aaa6a93a366276d547ec68e9
plan_head_after: 728a7859b84f7cc1df4687c78a12dfd7ef91bc1c
---

# Phase 28 Plan 06: Typed reads for buy, resume, detection and private approval Summary

Every contract read in the buy path, resume, detection and the private approval now goes through `readContract` with its D-06 role. The requests are the same `eth_call`s as before. The router and approval writes go through `getFunction('<name>')` inside the same lock scopes. Nothing the bot does changes. The run-time check is still 28-08's job.

## What was built

- **Snipe V2/V3 (tracer, Task 1).** Floor quote: router `getAmountsOut` (V2) and quoter `quoteExactInputSingle` (V3), role shared. Candidate metadata: `symbol`/`name`/`decimals`, plus the V2 pair's `token0`/`getReserves`, role candidate. Post-buy `balanceOf`, role held. `reserves[0]`/`[1]` are the same Result entries as `reserve0`/`reserve1`. `skipBuyNoFloor`, the debug logs, the `'?'` defaults and `decimals = 18` are unchanged, and so is `floorFromQuote`'s guard (D-11). `snipeFloorV2` takes `dex.routerAddress` (snipeV2.ts:114).
- **Deliberate buy.** Balance before and after: role buying. The `warn + assume 0` catch is unchanged. Private and public floor quotes: role shared, read from the wallet. `DeliberateBuyRefused` and the WR-03 public-quote guard are unchanged. Pair `getPair`: role shared, and the `''` fallback is unchanged. Post-buy `balanceOf`: role held. In the public leg, `estimateGas` and `populateTransaction` go through `getFunction('swapExactETHForTokensSupportingFeeOnTransferTokens')`, a single ROUTER_ABI entry. `populateTransaction` is still inside `signPublicLeg`, which runs inside `withNonceLock`.
- **Arm, reorg watch, intents.** These reads use role held: armPosition `allowance`, buyFinality `balanceOf` (one read per loop pass, as before), intentArm `balanceOf` (2 sites), intents `balanceOf`, and intentCommon `aboveDust` `decimals` (catch → `true` unchanged). intentCommon `factoryPool` `getPool`/`getPair` uses role shared.
- **Resume.** The resume `balanceOf` uses role held and is read from the wallet as before.
- **Detection.** alphaDrop's factory `getPair`/`getPool` and the pair's `token0`/`token1` use role shared. The "alpha route skipped" and outcome paths are unchanged.
- **Private approval.** `approve.populateTransaction` and the passthrough `approve(...)` send go through `getFunction('approve')`, a single ERC20_ABI entry. Both stay inside `approvePrivatelyLocked`, which refuses to run outside the nonce lock.

`new Contract(` sites left in these directories are all write or encode holders. deliberateBuy.ts:49 is the router, used for `interface.encodeFunctionData` and handed to the public leg. snipeV2.ts:112 and snipeV3.ts:134 are routers used only for `interface.encodeFunctionData`. dexListener.ts:51 and httpPolling.ts:166 are factories used for events and the Interface. privateApproval.ts:135 is the token whose `approve` is called through `getFunction`.

## AC-13 evidence: the two `decimals = 18` sites

- **V2:** snipeV2.steps.ts:130 declares `decimals: number | bigint = 18`. Line 132 assigns it from the read, inside the try. Its only read is snipeV2.steps.ts:195, the `decimals` field of `buildV2NewTokenAlert({...})` (call at :193). newTokenAlert.ts:40 types that field `number | bigint | string`, and newTokenAlert.ts:67 uses it only in the alert text (`Decimals: \`${a.decimals}\``). No amount, floor or sizing uses it.
- **V3:** snipeV3.steps.ts:191 declares `decimals: number | bigint = 18`. Line 193 assigns it. It is never read: `buildV3NewTokenAlert` has no decimals field, and ESLint reports `decimals` (and `name`) assigned but never used, as it did at HEAD. The read stays so the requests do not change.
- The annotation `number | bigint` is the truth: ethers returns `uint8` as a bigint. The default and both behaviors are unchanged.

## Deviations from Plan

1. **[Rule 2] `deliberateBuy.steps.publicleg.ts` added.** The plan names deliberateBuy.ts for "router writes through getFunction". But deliberateBuy.ts only encodes calldata. The router's write calls (`estimateGas`, `populateTransaction`) and the public `getAmountsOut` read are in the public-leg file, which receives the router. Before this plan it had 3 index-access errors under the flag. Converted as the plan intended. `publicLegFloor` no longer takes the router it stopped using.
2. **[Rule 3] snipeV2.ts committed with Task 1.** `snipeFloorV2` now takes the router address, so its one caller changed in the same commit. snipeV3.ts needed no change: it has no router method call, only `interface.encodeFunctionData`.
3. **[Plan premise] dexListener and httpPolling unchanged.** The plan expected the `filters` index. Both subscribe with `factory.on(eventName, listener)` and read topics from `Interface.getEvent`, and neither reports an error under `--noUncheckedIndexedAccess`. Moving `on`/`off` to a `getEvent()` object would change how ethers keys the subscription, so the listener-identity guarantee is kept by not touching them. Their `getEvent(...)!` non-null assertions are lint work (28-39..28-42).
4. **[Index-clean rule] resumeExit.ts.** Its rejected-outcome loop now walks `steps` and reads `outcomes[i]` with `outcome?.status !== 'rejected'`. `Promise.allSettled` keeps order and length, so the same escalations go out in the same order. This is not a money-path guard.
5. **[Index-clean / type truth] isList helper** in the public leg. See decisions. It is not a new guard: the same `Array.isArray` check.
6. **Kept on purpose for 28-12** (its Table D list): `floorFromQuote(amountsOut[1], ...)` at snipeV2.steps.ts:225 and deliberateBuy.steps.ts:99, `l.topics[2]` at intentCommon.ts:82/163, and `hashes[hashes.length - 1]` at intents.ts:75. Each now reports TS2345/TS2532 under the flag. They report no TS2722.
7. **Tracer gate.** The Task 1 verify ran on the exact code that was committed (0885c6ad). It was not re-run after the commit: CLAUDE.md forbids repeated runs.

## Checks run (once each)

- `npm run typecheck`: pass after each task.
- `tsc --noUncheckedIndexedAccess`: 0 TS2722 in src/execution, src/app, src/detection and privateApproval. The only errors left in changed files are the item 6 lines.
- realpath tests, all passed:
  - Task 1: snipeNewPair, snipeNewV3Pool, newTokenAlertAfterSafety and flashbots-v2, 40 tests.
  - Task 2: deliberateBuyBody, decideIntent, buyIntents, buyIntentKillPoints, deliberateHeld, buyClaim and ordering/boot, 77 tests. After the isList change, deliberateBuyBody (the public leg's test, 24 tests) ran once on the new code.
  - Task 3: factoryRescan, otherRoutes and flashbots-v3, 12 tests.
- `npm run check:census`: 17 signing sites (locked 15, unlocked 2, unknown 0), floor 17, 0 problems. Run after Tasks 2 and 3.
- `npm run check:commits`: PASS.
- `git diff --stat a745c2bf..HEAD -- test/realpath/recordings`: empty.
- ESLint (no-unnecessary-condition off) reports no problem on a line this plan introduced. The problems left are on untouched lines: template-literal numbers, `no-confusing-void-expression`, the existing `name`/`decimals` unused vars in the snipe steps, alphaDrop's `dex as DexConfigV2`, and the `any` from ethers' untyped `approve` send at privateApproval.ts:215, which was also `any` before. All belong to the lint plans.

## Findings

None. No S0–S4 found. No rail or trading-behavior change.

## Known Stubs

None.

## Self-Check: PASSED
- FOUND: all 15 modified files; this SUMMARY
- FOUND commits: 0885c6ad, 98f8ef99, 8f2e59cb, f3ed3611, 728a7859
