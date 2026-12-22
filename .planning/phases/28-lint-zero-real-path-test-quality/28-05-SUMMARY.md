---
phase: 28-lint-zero-real-path-test-quality
plan: 05
subsystem: exit / infra
status: complete
tags: [typing, abitype, contract-reads, QUAL-03]
requires: [28-04]
provides:
  - "src/infra/contractRead.ts: readContract, ReadRole, ReadResult, ReadArgs, ReadFnName, ReadContext, ReadRequest, the abitype Register"
  - "src/infra/abis.ts as const, struct params without the tuple keyword"
  - "every exit-domain contract read typed through readContract with its D-06 role"
affects: [28-06, 28-07, 28-08, 28-12, 28-39..28-42]
tech-stack:
  added: []
  patterns: ["readContract(ctx, { address, abi, fn, args, runner, role }) = new Contract(...).getFunction(fn).staticCall(...args)", "contract writes through contract.getFunction('<name>')"]
key-files:
  created: [src/infra/contractRead.ts]
  modified:
    - src/infra/abis.ts
    - eslint.config.mjs
    - scripts/check-signing-census.ts
    - src/exit/positionMemory.ts
    - src/exit/fullSell.ts
    - src/exit/fullSell.steps.ts
    - src/exit/fullSell.steps.fallback.ts
    - src/exit/fullSell.steps.private.ts
    - src/exit/fullSell.steps.record.ts
    - src/exit/partialSell.ts
    - src/exit/partialSell.steps.ts
    - src/exit/partialSell.steps.record.ts
    - src/exit/nonClosing.ts
    - src/exit/reorg.ts
    - src/exit/monitor.ts
    - src/exit/attemptRecord.ts
    - src/exit/attemptRecord.steps.ts
    - src/exit/pricing.ts
    - src/exit/sellFloor.ts
    - src/exit/publicFallbackV2.ts
    - src/exit/publicFallbackV3.ts
    - src/exit/publicFallbackV2.steps.ts
    - src/exit/publicFallbackV3.steps.ts
    - src/exit/sellTx.ts
decisions:
  - "abitype 1.3.0 marks ParseAbi deprecated (in favour of ox, not a dependency): one eslint.config.mjs block turns no-deprecated off for src/infra/contractRead.ts only; ParseAbi is referenced once (type Parsed)"
  - "The signing census excluded .staticCall/.estimateGas/.populateTransaction only for a named method; a computed name (readContract's getFunction(fn)) read as an unknown-lock signing site. The exclusion now runs before the computed-name check"
  - "ensureApproval reads allowance through the passed token's own runner (token.runner), because the fork replay passes a provider-backed token; ReadRequest.runner accepts null as new Contract does"
metrics:
  duration: 14min
  completed: 2026-12-22
actuals:
  tokens: 16000
  tasks: 3
  commits: 11
plan_head_before: 2c9b0f341f85ffab0556c98d969f57e12cf2420e
plan_head_after: 6d3788fc59629fb1b5ae2aee441afdbfe958e9f9
---

# Phase 28 Plan 05: Typed contract reads (readContract) for the exit domain Summary

`readContract` in `src/infra/contractRead.ts` takes each read's result type from the `as const` ABI text through abitype 1.3.0. Every exit-domain read goes through it with its D-06 role: 22 `balanceOf`, 3 `allowance`, 2 `decimals`, 3 quoter quotes and 3 router quotes (pricing has 2 of each, sellFloor 1). The requests are the same `eth_call`s as before. Nothing the bot does changes; the run-time check is still 28-08's job.

## What was built

- **contractRead.ts.** `readContract(ctx, { address, abi, fn, args, runner, role, overrides? })` builds `new Contract(address, abi, runner)` and calls `getFunction(fn).staticCall(...args)`. `overrides` is added only when given. Without the `staticCall` ethers would route a view call to the same place, so the request does not change. It has no catch, log or alert. It uses the abitype `Register` (`intType`/`bigIntType: bigint`, `addressType: string`). `ReadArgs` uses `Loose<>`, so number arguments still compile. `ReadContext` is `{ chain: { name }, log: { error }, alert? }`, which `ChainContext` satisfies. contractRead imports only `ethers` and `abitype` types.
- One-time type check: a scratch file, compiled and deleted. It gave `decimals` → `bigint`, quoter → `readonly [bigint, bigint, bigint, bigint]`, `getAmountsOut` → `readonly bigint[]`, and an unknown function name → compile error.
- **abis.ts.** All 10 arrays are `as const`. The three struct parameters are written `(...) params` (`grep -c 'tuple('` = 0; `grep -c 'as const'` = 10). The header now reads `// src/infra/abis.ts`.
- **Exit reads, by role:**
  - held: `balanceOf` in fullSell, fullSell.steps, partialSell, partialSell.steps, nonClosing, attemptRecord, attemptRecord.steps, reorg, monitor, fullSell.steps.fallback/.private/.record, partialSell.steps.record and publicFallbackV2/V3.steps; `allowance` in publicFallbackV2, publicFallbackV3 and sellTx `ensureApproval`; `decimals` in positionMemory.
  - shared: the quoter and router quotes in pricing and sellFloor.
- Every catch and fail-safe is unchanged: `held = -1n` "keep monitoring", the `null` returns with their debug and warn logs, and positionMemory's 0..255 range checks.
- **Writes.** In publicFallbackV2/V3.steps, `token.approve(...)`, `.approve.populateTransaction` and the router `swapExactTokensForETHSupportingFeeOnTransferTokens` / `multicall` `.populateTransaction` now go through `getFunction('<name>')`. That is the same method object (ethers' Contract proxy returns `getFunction(prop)`), and they sit in the same `withNonceLock` scopes.

## `new Contract(` sites left in src/exit (all write/encode holders)

- `fullSell.ts:290` and `partialSell.ts:54`: the token Contract handed down for the approval. Its approve calls go through `getFunction('approve')`, and `ensureApproval` reads through its runner.
- `publicFallbackV2.ts:43`: the router whose swap is called through `getFunction`.
- `publicFallbackV3.ts:94`: the swapRouter, used for `interface.encodeFunctionData` and `getFunction('multicall')`.
- `sellTx.ts:42` and `:78`: routers with no runner, used only for `interface.encodeFunctionData`.

## Deviations from Plan

1. **[Rule 3, blocking] ESLint `no-deprecated` on `ParseAbi`.** abitype 1.3.0, which D-04 pins exactly, deprecates its human-readable parser in favour of ox, and ox is not an approved dependency (D-13). I added one config block for `src/infra/contractRead.ts` only, naming the rule, the file and the reason, and listed it in the header's exceptions. ParseAbi is referenced in one alias. Commit d9bd7dc4.
2. **[Rule 3, blocking] The signing census counted readContract as a signing site.** The census excluded `.staticCall` only after its computed-name check, so `getFunction(fn).staticCall` came out as an unknown-lock site outside the signer set. That is a CI-blocking failure. I moved the `METHOD_OPS_EXCLUDED` check ahead of the `method === null` check. staticCall, estimateGas and populateTransaction never sign, whatever the method. Census after the change: 17 signing sites (locked 15, unlocked 2, unknown 0), floor 17, 0 problems, the same signing sites as before. Commit e0717819. **The operator should hear of this: it is a change to a gate script.**
3. **[Rule 2] Reads Table A missed.** fullSellLocked and partialSell hand a token `Contract` down. Seven reads on it sat in files the plan did not list: fullSell.steps.fallback:58, fullSell.steps.private:155, fullSell.steps.record:66, partialSell.steps.record:110, publicFallbackV2.steps:281, publicFallbackV3.steps:227 and sellTx `ensureApproval`. The must-have "every exit read" needs them, so they go through readContract. Each uses the same address (`tokenAddress`) and runner (`ctx.wallet`) as the token, whose only creators are fullSell.ts and partialSell.ts. The exception is `ensureApproval`, which uses `token.runner`: the operator-run fork replay passes a provider-backed token, and this keeps its request unchanged. So `ReadRequest.runner` now also accepts `null`.
4. **[Index-clean rule] attemptRecord.ts `receiptSoldToken`.** `l.topics[1] !== undefined &&` now follows the existing `l.topics.length >= 3`, which already guarantees it, so behaviour is the same. It is not a new money-path guard.
5. **Kept on purpose.** `BigInt(amounts[1])` in pricing.ts (2 sites) and sellFloor.ts (1 site) stays, as the plan says (28-12, AC-13). Today `BigInt(undefined)` throws into the `null` path. ESLint now reports `no-unnecessary-type-conversion` on these three lines, and with the flag on the compiler reports TS2345. Both are left for 28-12.
6. **Process.** Task 2 was verified once over all its files and committed in 5 groups; Task 3 in 4. I did not re-run the tracer verify after Task 1's commit: CLAUDE.md forbids repeated runs, and after the run only a type alias and the config block changed, both checked by typecheck.

## Checks run (once each)

- `npm run typecheck`: pass after each task.
- With the `--noUncheckedIndexedAccess` flag: the TS2722 contract-method errors in src/exit are gone. The only errors left in changed files are the `amounts[1]` TS2345 lines kept for 28-12. attempts.ts and worker.ts were not touched.
- realpath tests, all passed:
  - amountReaders and exitPricing: 16 tests.
  - fullSellLocked, executePartialSell, recordAttemptFromChain, pollExitStrategy and exitAttemptKillPoints: 78 tests.
  - exitPricing, publicFallbackV2, publicFallbackV3, scenarios/flashbots-v2 and flashbots-v3: 53 tests.
- Unit, passed: ethersV6ToolboxConfig (14 tests, reads eslint.config.mjs) and signingCensusGate (the census self-test).
- `npm run check:census`: 0 problems. `npm run check:commits`: PASS.
- `git diff --stat a745c2bf..HEAD -- test/realpath/recordings`: empty.
- ESLint (no-unnecessary-condition off): contractRead.ts, abis.ts and eslint.config.mjs are clean. The problems left in the other changed files are on lines this plan did not touch (template numbers, `any` from ethers' untyped write methods), plus item 5. They belong to the lint plans.

## Findings

None. No S0–S4 found; no rail or trading-behaviour change.

## Known Stubs

None.

## Self-Check: PASSED
- FOUND: src/infra/contractRead.ts, src/infra/abis.ts (as const), this SUMMARY
- FOUND commits: d9bd7dc4, 21074a2c, 9ef60966, e35d3fb8, 9bb2d837, b1425c8d, 51eaa781, e0717819, 23d3d1d5, c6d11088, 6d3788fc
