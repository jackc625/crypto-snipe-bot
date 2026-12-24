---
phase: 28-lint-zero-real-path-test-quality
plan: 46
subsystem: testing
tags: [fast-check, property-tests, nonce-lock, claims, TEST-08]
status: complete
requires: [28-45]
provides:
  - six fast-check property files on the real code (five unit, one real-path) with the D-17 seed rule
  - AUD-DB-052 registered (S4, owner phase 29) with its knownBug test
affects: [28-50, 28-55]
tech-stack:
  added: []
  patterns:
    - "propertyParams() from test/unit/properties/seed.ts in every fc.assert"
key-files:
  created:
    - test/unit/properties/seed.ts
    - test/unit/properties/minOut.property.test.ts
    - test/unit/properties/feeCeiling.property.test.ts
    - test/unit/properties/envParsers.property.test.ts
    - test/unit/properties/priceMultiple.property.test.ts
    - test/unit/properties/nonceLock.property.test.ts
    - test/realpath/properties/claims.property.test.ts
    - test/realpath/triage/AUD-DB-052.test.ts
    - .planning/audit/findings/AUD-DB-052.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
key-decisions:
  - "28-46: the minimum-output property asserts what floorFromQuote documents at 0% and 100% slippage (a refusal), not the plan's 'slippage 0 gives the quote'"
  - "28-46: AUD-DB-052 (S4, owner phase 29): a native amount above its maximum by less than a number can hold is accepted; the env property steps past it and the knownBug test asserts the refusal"
requirements-completed: [TEST-08]
coverage:
  - id: D1
    description: "Money-math properties: minimum output, fee ceiling, env parsers, price multiple and partial sells"
    requirement: TEST-08
    verification:
      - kind: unit
        ref: "test/unit/properties/{minOut,feeCeiling,envParsers,priceMultiple}.property.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Interleaving properties on the real withNonceLock and the real buy and sell claims"
    requirement: TEST-08
    verification:
      - kind: unit
        ref: "test/unit/properties/nonceLock.property.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/properties/claims.property.test.ts"
        status: pass
    human_judgment: false
duration: 6 min
completed: 2026-12-22
estimate:
  tokens: 100000
  tasks: 3
actuals:
  tokens: 10000
  tasks: 3
  commits: 4
plan_head_before: c9342408d8d89581bb25d6739dff10a0d703ccda
plan_head_after: 7768bfb9a287c77ad6f2e120e9c77d9c2d2dc36a
---

# Phase 28 Plan 46: Property tests Summary

Six fast-check property files run the real money math, the real nonce lock and the real buy and sell claims. CI uses the fixed seed 20261221 and a local run gets a fresh one. Each file was seen failing once against a deliberate break. The env parser property found one S4 bug, AUD-DB-052.

- **Started:** 2026-12-22T16:56:23Z
- **Files:** 9 created, 1 modified. `src/` is unchanged.

## What runs

- **minOut** (3 cases, 100 runs each): any quote below 2^256 and any slippage from 0 to 10000 bps. The floor is exact, rounded down, above 0 and never above the quote, or the call refuses where documented. `pctToBps` is tested for 0 to 100% and for values that are not finite numbers.
- **feeCeiling** (2 cases, 100 runs each): at the ceiling, 1 wei below and 1 wei above, on the buy, sell and anti-rug legs. `capFeeToCeiling` caps and `enforceGasPriceCeiling` refuses.
- **envParsers** (2 cases, 218 runs each): all 118 registered settings (34 global, 21 per chain on 4 chains) on every run. Both limits pass, values outside are refused with the setting named, and blank gives the default.
- **priceMultiple** (2 cases, 100 runs each): the multiple the real `pollExitStrategy` computes and logs, for any two quotes, probe size and decimals from 0 to 255. Partial sells of any accepted targets never total more than the position. The first case takes about 3 s, for its quotes over a loopback node.
- **nonceLock** (1 case, 100 runs): 2 to 6 users in both lanes, some failing after their send, in any order.
- **claims** (1 case, 100 runs, 0.7 s, real-path project): 2 to 8 buy and sell triggers on two tokens in either address case, on a scenario's real chain context.

## AC-31: each property seen failing once

One break per file, one run each with `CI=1` (seed 20261221), restored with `git checkout -- <file>`. `git status --porcelain src` was empty after each.

1. **minOut**: `floorFromQuote` rounds up. Path `3:1:0(x255):2:1(x13)` (271 parts). Counterexample `[1n,1]`: expected the `floor-zero` refusal, got a floor.
2. **feeCeiling**: `capFeeToCeiling` lets a max fee 1 wei above the ceiling through. Path `0:0:0:0:0`. Counterexample `[1n,1n,"buy",1n]`: expected `maxFeePerGas` 1, got 2.
3. **envParsers**: the minimum check removed from `acceptsNumber`. Path `1`. Counterexample `["RPC_TIMEOUT_MS",1]`: `RPC_TIMEOUT_MS=999 was accepted as 999`.
4. **priceMultiple**: the poll accepts a baseline price of 0, so it divides by 0. Path `0:0:0`. Counterexample `[0n,0n,1n,0]`: the multiples were `[NaN, NaN]`.
5. **nonceLock**: `release()` does not clear the holder. Path `0:0:0`. Counterexample: two priority users, neither failing. Expected runs `[1, 1]`, got `[1, 0]`. `s.report()` order: `resolved user 0 arrives; resolved user 1 arrives; resolved user 0 reads the nonce; resolved user 0 sends`.
6. **claims**: the already-claimed check in `claimBuy` disabled. Path `0:0:0`. Counterexample: two buy triggers for the scenario token, both arriving before either finishes. Trigger 1 was claimed while trigger 0 held the token.

## Finding

**AUD-DB-052** (S4, no capital impact, owner phase 29). The parser compares a setting as a number, but the bot uses the operator's text for native amounts. `ETH_SNIPE_AMOUNT=1000.000000000000000001` passes the 1000 maximum and would be used as 1000 ETH + 1 wei. The same holds for MAX_CAPITAL, MIN_LIQUIDITY and GAS_BUFFER at their maximums. The excess is always below 0.0000000001 ETH. `test/realpath/triage/AUD-DB-052.test.ts` asserts the refusal through `knownBug`, and `check.ts --stage triage` passes.

Seen, not registered: `pctToBps` returns Infinity for a finite percent above about 1.8e306. No setting allows such a value, and `floorFromQuote` refuses the result.

## Task commits

1. `7c5fd668` test: minimum-output property and the seed rule
2. `ac8f0597` test: fee ceiling, env parser and price-multiple properties
3. `db8784d9` test: interleaving properties, the AUD-DB-052 knownBug, the prune-list tally
4. `7768bfb9` docs: register AUD-DB-052

## Deviations from Plan

1. **0% and 100% slippage.** The plan says "slippage 0 gives the quote". The code documents a refusal for both (allowed range 1 to 9999 bps, OD-15), so the property asserts the refusal.
2. **One step outside a maximum.** For the four settings of AUD-DB-052 the env property uses the smallest step a number can tell apart from the limit. The exact step is asserted by the knownBug test, as section 8 of the execution rules requires.
3. **Lock scheduling.** The nonce lock property releases the scheduled steps one at a time instead of `s.waitFor(Promise.allSettled(runs))`. With a lock that is never released, `waitFor` would hang until the test timeout and give no counterexample.
4. **Tracer re-run skipped.** Task 1's check was not repeated before Task 2, because CLAUDE.md forbids repeated runs. Task 2's check ran the same file again.

No change to what a gate or checker accepts.

## Checks

Per commit: the new files' own tests with `CI=1`, `npm run typecheck`, ESLint on the new files, all exit 0. `npm run check:realpath-mocks`: 0 violations. No fresh-seed local run was made; the first is the next gate.

## Self-Check: PASSED
