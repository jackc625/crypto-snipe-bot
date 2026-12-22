---
phase: 28-lint-zero-real-path-test-quality
plan: 07
subsystem: safety / anti-rug / submission / infra
status: complete
tags: [typing, contract-reads, QUAL-03, AC-8]
requires: [28-06]
provides:
  - "every contract read in src/safety and src/anti-rug typed through readContract with its D-06 role; tradingEnabled and the four limit probes role optional"
  - "parseRevert(abi, data) in src/infra/contractRead.ts: a revert typed from the ABI text (custom errors plus ethers' built-in Error and Panic)"
  - "decodeResult(ctx, { abi, fn, data, role }) in src/infra/contractRead.ts: a raw eth_call answer typed as readContract types a read"
  - "AC-8 across src/: no TS2722 under --noUncheckedIndexedAccess, no contract-result cast"
affects: [28-08, 28-12, 28-13, 28-22, 28-26]
tech-stack:
  added: []
  patterns: ["a typed boundary as an overload signature over an `unknown` implementation (parseRevert, decodeResult), the counterpart of readContract's getFunction generic"]
key-files:
  created: []
  modified:
    - src/safety/tokenSafety.ts
    - src/safety/liquidity.ts
    - src/safety/honeypot/checkerContract.ts
    - src/anti-rug/lpBaseline.ts
    - src/anti-rug/signals/rules.ts
    - src/submission/mev/gasMath.ts
    - src/infra/contractRead.ts
decisions:
  - "parseRevert and decodeResult declare their typed result through an overload signature whose implementation returns unknown. ethers has no generic for parseError or decodeFunctionResult. This is the same unchecked boundary as readContract's getFunction generic, kept in contractRead.ts where 28-08's CheckedInterface check will make it true at run time. No `as` at any call site."
  - "Revert<A> includes ethers' built-in Error(string) and Panic(uint256): Interface.parseError matches them for any ABI (ethers 6.17.0 interface.js:574-579), so the type tells the truth for the checker's unrecognized-revert branch"
  - "liquidity.ts keeps contract.on/off('Mint', listener) by name, as 28-06 kept dexListener/httpPolling: the name form compiles under the flag. Only `pool.filters.Mint()` (the TS2722 site) became `pool.getEvent('Mint')()`, which is what the filters proxy calls"
metrics:
  duration: 14min
  completed: 2026-12-22
actuals:
  tokens: 8200
  tasks: 3
  commits: 4
plan_head_before: 80e925f24c002bb7016899dcaddb3f109c6bf5ab
plan_head_after: e164b96741253e8726fd1aec608a268980accc69
---

# Phase 28 Plan 07: Typed safety, anti-rug, honeypot-checker and L1-fee reads Summary

Every contract read in safety and anti-rug now goes through `readContract` with its D-06 role. The honeypot checker's revert results are typed from the checker ABI. The L1 fee oracle answer is decoded by a typed helper. With this plan, no contract read or decode in src/ is untyped or cast (AC-8). The requests are the same `eth_call`s, and every refusal and log is unchanged. The run-time check is still 28-08's job.

## What was built

- **Token safety (tracer, Task 1, b2af6651).**
  - `isLiquidityLockedForChain`: LP `balanceOf` and `totalSupply`, role candidate. The `BigInt(...)` wrappers of a bigint were dropped.
  - `checkTokenMetadataForChain`: `symbol`, `name` and `decimals` use role candidate. `tradingEnabled` uses role optional and keeps its `.catch(() => true)`. `decimals < 6 || > 18` became `6n`/`18n` (decimals is a uint8 bigint), which gives the same answer for every value.
  - `simulateSwapForChain`: the router `swapExactETHForTokens` staticCall, role shared, with the same `{ value }` override (one ROUTER_ABI entry by that name).
  - `isLiquiditySufficientForChain`: `token0` and `getReserves`, role candidate, still sequential. `reserves[0]`/`[1]` are the Result's `reserve0`/`reserve1`.
  - `hasMaxWalletOrTxLimitsForChain`: `totalSupply` uses role candidate. The four probes are an `as const` name union with role optional, and their silent catch is unchanged.
- **Liquidity and checker (Task 2, 92e6fc60).**
  - `v3LiquidityGate`: both quoter quotes, role shared. The `BigInt()` of a bigint was dropped.
  - The same-block Mint query uses `pool.getEvent('Mint')()`.
  - checkerContract `decodeTerminalRevert` uses `parseRevert(HONEYPOT_CHECKER_ABI, revertData)`. `RoundtripResult`/`V3` args are `readonly [bigint, bigint, bigint]` and the reason errors' arg is `string`. `String()` of that string was dropped; the template gives the same text. `sanitizeReason` still runs on every gating reason.
  - The probe arrays and amounts are `Probes<T> = readonly [T, T, T]`. `Promise.all` takes the three calls in the same order. `aggregateProbes` builds the three summaries by fixed index.
  - The module `iface` stays for `encodeFunctionData`.
- **Anti-rug (Task 2, b2e9ee51).**
  - lpBaseline and rules: V2 `getReserves`/`totalSupply` and V3 `liquidity`/`slot0` use role held, with the same `Promise.all` order.
  - rules signal 3: the held `balanceOf` uses role held and the `quoteExactInputSingle` quotes use role shared. The `BigInt(x.toString())` lines are unchanged.
- **L1 fee oracle (Task 3, e164b967).**
  - `decodeResult(ctx, { abi, fn, data, role })` returns the value itself for one output and the Result for several, as ethers' staticCall does.
  - gasMath keeps `L1_FEE_ORACLE_ABI_TEXT` (`as const`) and builds its Interface from it for the encode. `exitL1FeeWei` decodes through `decodeResult` with role shared and ctx `{ chain, log: sink, alert: opts.alert }`. The `as unknown as [bigint]` cast and the `BigInt()` of a bigint are gone. A decode failure still throws into the same catch: log, alert, `FeeMarketUnavailableError`.

Not contract reads, left as they are (RESEARCH A1, Pattern 1):
- `bytecodeScan.ts:298` is the raw beacon `eth_call`, decoded by hand.
- The bloxroute/passthrough `provider.call` simulations discard their result.

## AC-8 sweep: `grep -rnE "as (number|bigint|any)\b|as unknown as" src`

None of the remaining hits is a contract result:
- **Config:** envParse.ts:40,49,94; schema/rules.ts:75,94-101; risk/affordability.ts:24,32 (ENV spec defaults).
- **Database:** deliberateExecute.ts:105 and attemptRecord.ts:18 (row ids); connection.ts:104,145, dbPath.ts:160,388,494 and dbSchema.ts:49,125 (pragma user_version and the statement stand-in).
- **Gas values:** bloxroute.steps.ts:96,103,112; flashbots.steps.ts:97,102,120,122; passthrough.ts:83,88,103,105 (txRequest gasLimit/value and applyGasMultiplier); gasMath.ts:399,404 and affordability.ts:84 (applyGasMultiplier).
- **Position value:** fullSell.steps.fallback.ts:234 (`feeTier`).
- **Provider and runtime internals:** chainState.ts:202,225,234; dexListener.ts:49; liquidity.ts:89; wsHealth.ts:25,63; wsOwner.ts:159,433,505; bids.ts:219 (socket/provider internals); processLock.ts:106,278 and singleton.ts:36 (globalThis); timers.ts:64 (timer handle).
- **Context and errors:** orchestrator.ts:178 and periodicChecks.ts:101 (`as any` on a registry/chain context); txSettle.steps.ts:109 (ctx); checkerContract.ts:111 (an error's `.code`).
- **Prose:** allowlists.ts:127, positionMemory.ts:347, processLock.ts:417, reconciliation.steps.attempt.ts:159 and receiptDecoder.ts:33-34 are comments.

## Deviations from Plan

1. **[Rule 3] contractRead.ts changed in Task 2 as well as Task 3.** Typing the checker's revert results needs a typed parse. It is in contractRead.ts because abitype's `ParseAbi` is allowed only there (eslint `no-deprecated` exception, 28-05). abi.ts did not need a change: it was already `as const` and abitype parses it.
2. **[Plan wording] "Mint subscription → getEvent('Mint')".** Only `pool.filters.Mint()` was converted. That was the TS2722 site, and it is the same call ethers' filters proxy makes. The `on`/`off('Mint')` subscription stays by name, like 28-06's dexListener/httpPolling decision. Both forms build the same subscription tag (contract.js getSubInfo), but the name form needed no change.
3. **[Lint caused by the typing] checkerContract `String(...)` of a typed string removed** (no-unnecessary-type-conversion). This is the same text for every string.
4. **Pre-existing lint on lines this plan did not write, left for the lint plans:**
   - tokenSafety.ts: 142 template numbers; 173 `tradingEnabled === false` (now reported as a boolean compare; kept, since `=== false` is the stricter form until 28-08's check); 203 `catch (e: any)`.
   - checkerContract.ts: 110-111 `(e as any).code`; 378 assertion.
   - liquidity.ts: 73 `!`; 109 and 114 void arrows; 170 and 184 templates.
   - gasMath.ts: 213, 224, 399, 404.
5. **Kept on purpose for 28-12 (Table D):** tokenSafety.ts:116 (`custodyReads[i]`, 28-12's ":114") still reports TS2322 under the flag. 28-12's other tokenSafety entry, ":283" (`token[fn]()`), is gone: this plan's optional-probe conversion removed it.
6. **Tracer gate.** The Task 1 verify ran on the exact committed code. It was not re-run, per CLAUDE.md.

## Checks run (once each)

- `npm run typecheck` after each task: pass.
- `tsc --noUncheckedIndexedAccess`:
  - 0 TS2722 in src/; the 91 left are in test/ (76) and scripts/ (15).
  - The other errors in changed files are pre-existing index-access lines owned elsewhere: rules.ts:78-98 and tokenSafety.ts:116 (28-12).
- ESLint (no-unnecessary-condition off): no problem on a line this plan wrote. contractRead.ts is clean.
- realpath tests:
  - Task 1: snipeNewPair, newTokenAlertAfterSafety and riskAndFees, 23 passed.
  - Task 2: dispatchAntiRugExit, antiRugArmUnbound, snipeNewV3Pool and AUD-ANTIRUG*, 32 files and 83 tests passed.
  - Task 3: AUD-TX-007/021/027/049, 14 passed.
- unit: gasPriceCeiling, 4 passed.
- `npm run check:census`: 17 sites (locked 15, unlocked 2, unknown 0), floor 17, 0 problems.
- `npm run check:commits`: PASS.
- `git diff --stat 80e925f2..HEAD -- test/realpath/recordings`: empty.
- `grep -c 'as unknown as \[bigint\]' src/submission/mev/gasMath.ts`: 0. `grep -c "role: 'optional'" src/safety/tokenSafety.ts`: 2.

## For the orchestrator: unit and integration files that swap out ethers' Contract now fail

I ran the changed modules' own unit and integration files once. The files that replace ethers' `Contract` with a hand-built `MockContract` fail with `(intermediate value).getFunction is not a function`, because readContract calls `getFunction(fn).staticCall`. This is not a behavior change: the real-path tests of the same code pass. Faking ethers is not allowed in this phase (D-10), and these files are scheduled for rewrite.
- **From this plan:**
  - unit/safetyBank/* (4 files); planned in 28-26 and later.
  - unit/anti-rug/lpBaseline and detectorEvaluator.
  - integration/v3HoneypotIntegration (28-26) and integration/anti-rug/multiSignalEnd2End (28-22).
- **From 28-05/28-06 (same cause):** unit/bot/snipeFailClean and unit/exitEngineSell (checked). The other ~20 `MockContract` files are probably affected too (`grep -rln "class MockContract" test/unit test/integration`).

The W1 gate (28-13) needs `suite.failed === 0`, and these rewrites come after it. 28-13 will fail on them unless the plan order or the gate's expectation is settled first. I did not patch the fakes.

## Findings

None. No S0-S4 found, and no rail or trading-behavior change.

## Known Stubs

None.

## Threat model

- **T-28-10:** the RoundtripResult status is typed (bigint). 28-08's parseError override in contractRead.ts (parseRevert's Interface) turns an over-range value into a failed read.
- **T-28-11:** `sanitizeReason` is unchanged on every gating reason and the outer-catch message.

## Self-Check: PASSED
