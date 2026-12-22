# Phase 28: mutation results of the six calculation modules

Stryker 10.2.0, run by `stryker/run.sh` in a throwaway clone (28-47, TEST-09, AC-32, AC-34). Full reports: `stryker/reports/`.
Each row below is one change no test noticed: "survived" (tests ran it and passed) or "no coverage" (no listed test runs it).

Class: "needs a test" is the default, also in doubt. "cannot matter" gives its reason: the change is equivalent, or it touches only the wording of an error, log line or label. Wording the operator receives in an alert, and every log op, counts as "needs a test".

The `FloorRefused` message texts are "cannot matter" by the plan's own example, although an exit alert repeats them as its cause.

## minOut

`src/submission/minOut.ts`, 60 mutants: 48 killed, 0 timeout, 6 survived, 6 no coverage. Score 80.00 (of covered: 88.89). 5 of 12 rows needed a test; 28-48 closed them.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| minOut.ts:33:46 | survived | StringLiteral | `` `no floor: the quote is ${String(quoteOut)} (it must be above 0)` `` → `` `` `` | cannot matter: only the FloorRefused message text; its code, which callers decide on, is unchanged | 28-48 |
| minOut.ts:36:57 | survived | StringLiteral | `` `no floor: slippage ${String(slippageBps)} bps is outside 1..${BPS - 1}` `` → `` `` `` | cannot matter: only the FloorRefused message text; its code, which callers decide on, is unchanged | 28-48 |
| minOut.ts:36:120 | survived | ArithmeticOperator | `BPS - 1` → `BPS + 1` | cannot matter: only the upper bound printed in the FloorRefused message text; the check itself is on another expression | 28-48 |
| minOut.ts:40:46 | survived | StringLiteral | `` `no floor: quote ${quoteOut} less ${slippageBps} bps rounds down to 0` `` → `` `` `` | cannot matter: only the FloorRefused message text; its code, which callers decide on, is unchanged | 28-48 |
| minOut.ts:50:64 | no coverage | BlockStatement | `` { const out = amounts[1]; if (out === undefined) throw new FloorRefused('qu … t be above 0)`); return out; } `` → `{}` | caught by `test/unit/minOut.test.ts` › "gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)" | 28-48 |
| minOut.ts:52:9 | no coverage | ConditionalExpression | `out === undefined` → `true` | caught by `test/unit/minOut.test.ts` › "gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)" | 28-48 |
| minOut.ts:52:9 | no coverage | ConditionalExpression | `out === undefined` → `false` | caught by `test/unit/minOut.test.ts` › "gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)" | 28-48 |
| minOut.ts:52:9 | no coverage | EqualityOperator | `out === undefined` → `out !== undefined` | caught by `test/unit/minOut.test.ts` › "gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)" | 28-48 |
| minOut.ts:52:51 | no coverage | StringLiteral | `'quote-zero'` → `""` | caught by `test/unit/minOut.test.ts` › "gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)" | 28-48 |
| minOut.ts:52:65 | no coverage | StringLiteral | `` `no floor: the quote is ${String(out)} (it must be above 0)` `` → `` `` `` | cannot matter: only the FloorRefused message text; its code, which callers decide on, is unchanged | 28-48 |
| minOut.ts:61:9 | survived | ConditionalExpression | `typeof pct !== 'number'` → `false` | cannot matter: equivalent: Number.isFinite does not convert, so it is false for every non-number and the same refusal is thrown with the same text | 28-48 |
| minOut.ts:62:57 | survived | StringLiteral | `` `no floor: slippage ${String(pct)}% is not a finite number` `` → `` `` `` | cannot matter: only the FloorRefused message text; its code, which callers decide on, is unchanged | 28-48 |

## amounts

`src/infra/amounts.ts`, 121 mutants: 75 killed, 0 timeout, 39 survived, 7 no coverage. Score 61.98 (of covered: 65.79). 30 of 46 rows needed a test; 28-48 closed them.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| amounts.ts:40:20 | survived | Regex | `/^(0\|[1-9][0-9]*)$/` → `/(0\|[1-9][0-9]*)$/` | caught by the existing `test/realpath/amountReaders.test.ts` › "the readers are action-specific: ..." (a buy amount of '0.01' is refused with the reader's own error). The first run did not run that case for this row: the module had been loaded by an earlier case. The static import in `test/unit/infra/amounts.test.ts` makes the final run use every listed case | 28-48 |
| amounts.ts:40:20 | survived | Regex | `/^(0\|[1-9][0-9]*)$/` → `/^(0\|[1-9][0-9]*)/` | caught by the existing `test/realpath/amountReaders.test.ts` › "the readers are action-specific: ..." (a buy amount of '0.01' is refused with the reader's own error). The first run did not run that case for this row: the module had been loaded by an earlier case. The static import in `test/unit/infra/amounts.test.ts` makes the final run use every listed case | 28-48 |
| amounts.ts:43:12 | survived | ConditionalExpression | `row.id !== undefined` → `true` | cannot matter: only the wording of a thrown error for a row without an id ("trades row undefined") | 28-48 |
| amounts.ts:43:76 | no coverage | StringLiteral | `` `a ${row.action} row` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:56:120 | survived | StringLiteral | `', '` → `""` | cannot matter: only the separator in a thrown error text | 28-48 |
| amounts.ts:64:35 | survived | ConditionalExpression | `row.action === 'fail' && row.amount_in !== null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one" | 28-48 |
| amounts.ts:64:50 | survived | StringLiteral | `'fail'` → `""` | caught by `test/unit/infra/amounts.test.ts` › "buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one" | 28-48 |
| amounts.ts:64:60 | no coverage | ConditionalExpression | `row.amount_in !== null` → `true` | caught by `test/unit/infra/amounts.test.ts` › "buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one" | 28-48 |
| amounts.ts:64:60 | no coverage | EqualityOperator | `row.amount_in !== null` → `row.amount_in === null` | caught by `test/unit/infra/amounts.test.ts` › "buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one" | 28-48 |
| amounts.ts:67:9 | survived | ConditionalExpression | `row.amount_in == null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one" | 28-48 |
| amounts.ts:67:48 | no coverage | StringLiteral | `` `buyCostWei: ${rowName(row)} has no amount_in` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:73:26 | survived | StringLiteral | `'sellProceedsWei'` → `""` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:74:9 | survived | ConditionalExpression | `row.amount_out === null \|\| row.amount_out === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:74:9 | survived | LogicalOperator | `row.amount_out === null \|\| row.amount_out === undefined` → `row.amount_out === null && row.amount_out === undefined` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:74:9 | survived | ConditionalExpression | `row.amount_out === null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:74:36 | survived | ConditionalExpression | `row.amount_out === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:75:28 | survived | StringLiteral | `'amount_out'` → `""` | cannot matter: only the column label in a thrown error text; the value is refused all the same | 28-48 |
| amounts.ts:80:26 | survived | StringLiteral | `'soldTokenUnits'` → `""` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:82:28 | survived | StringLiteral | `'amount_in'` → `""` | cannot matter: only the column label in a thrown error text; the value is refused all the same | 28-48 |
| amounts.ts:87:26 | survived | StringLiteral | `'gasWei'` → `""` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:88:9 | survived | ConditionalExpression | `row.gas_cost === null \|\| row.gas_cost === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:88:9 | survived | LogicalOperator | `row.gas_cost === null \|\| row.gas_cost === undefined` → `row.gas_cost === null && row.gas_cost === undefined` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:88:9 | survived | ConditionalExpression | `row.gas_cost === null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:88:34 | survived | ConditionalExpression | `row.gas_cost === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:89:28 | survived | StringLiteral | `'gas_cost'` → `""` | cannot matter: only the column label in a thrown error text; the value is refused all the same | 28-48 |
| amounts.ts:99:9 | survived | ConditionalExpression | `row.action !== 'buy'` → `false` | caught by `test/unit/infra/amounts.test.ts` › "buyGasWei and positionTokenUnits refuse a row that is not a buy" | 28-48 |
| amounts.ts:99:47 | no coverage | StringLiteral | `` `buyGasWei: ${rowName(row)} is not a buy row` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:100:9 | survived | ConditionalExpression | `row.buy_gas_wei === null \|\| row.buy_gas_wei === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:100:9 | survived | LogicalOperator | `row.buy_gas_wei === null \|\| row.buy_gas_wei === undefined` → `row.buy_gas_wei === null && row.buy_gas_wei === undefined` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:100:9 | survived | ConditionalExpression | `row.buy_gas_wei === null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:100:37 | survived | ConditionalExpression | `row.buy_gas_wei === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:101:28 | survived | StringLiteral | `'buy_gas_wei'` → `""` | cannot matter: only the column label in a thrown error text; the value is refused all the same | 28-48 |
| amounts.ts:111:9 | survived | ConditionalExpression | `row.action !== 'buy'` → `false` | caught by `test/unit/infra/amounts.test.ts` › "buyGasWei and positionTokenUnits refuse a row that is not a buy" | 28-48 |
| amounts.ts:111:47 | no coverage | StringLiteral | `` `positionTokenUnits: ${rowName(row)} is not a buy row` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:112:9 | survived | ConditionalExpression | `row.position_token_units === null \|\| row.position_token_units === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:112:9 | survived | LogicalOperator | `row.position_token_units === null \|\| row.position_token_units === undefined` → `row.position_token_units === null && row.position_token_units === undefined` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:112:9 | survived | ConditionalExpression | `row.position_token_units === null` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:112:46 | survived | ConditionalExpression | `row.position_token_units === undefined` → `false` | caught by `test/unit/infra/amounts.test.ts` › "an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0" | 28-48 |
| amounts.ts:113:28 | survived | StringLiteral | `'position_token_units'` → `""` | cannot matter: only the column label in a thrown error text; the value is refused all the same | 28-48 |
| amounts.ts:132:9 | survived | ConditionalExpression | `!Number.isFinite(n) \|\| n < 0` → `false` | caught by `test/unit/infra/amounts.test.ts` › "ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount" | 28-48 |
| amounts.ts:132:9 | survived | LogicalOperator | `!Number.isFinite(n) \|\| n < 0` → `!Number.isFinite(n) && n < 0` | caught by `test/unit/infra/amounts.test.ts` › "ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount" | 28-48 |
| amounts.ts:132:32 | survived | ConditionalExpression | `n < 0` → `false` | caught by `test/unit/infra/amounts.test.ts` › "ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount" | 28-48 |
| amounts.ts:132:32 | survived | EqualityOperator | `n < 0` → `n <= 0` | caught by `test/unit/infra/amounts.test.ts` › "ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount" | 28-48 |
| amounts.ts:132:55 | no coverage | StringLiteral | `` `ethNumberToWei: ${n} is not a non-negative finite amount` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| amounts.ts:136:50 | survived | MethodExpression | `frac.slice(0, 18)` → `frac` | caught by `test/unit/infra/amounts.test.ts` › "ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount" | 28-48 |
| amounts.ts:136:71 | survived | StringLiteral | `'0'` → `""` | cannot matter: equivalent: ethers 6.17.0 FixedNumber.fromString accepts an empty decimal part (`[0-9]*`), so parseEther('5.') equals parseEther('5.0'), and the whole part is never empty | 28-48 |

## affordability

`src/risk/affordability.ts`, 66 mutants: 60 killed, 0 timeout, 5 survived, 1 no coverage. Score 90.91 (of covered: 92.31). 4 of 6 rows needed a test; 28-48 closed them.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| affordability.ts:26:49 | survived | BlockStatement | `` { const d = ENV_NUMBER_SPECS[key]?.default; if (typeof d !== 'number') thro … NV_NUMBER_SPECS`); return d; } `` → `{}` | caught by `test/realpath/modules/preflight/exitAffordability.test.ts` › "refuses to load when EXIT_GATE_SELL_GAS_BUFFER has no numeric default (never a made-up multiplier)" | 28-48 |
| affordability.ts:27:15 | survived | OptionalChaining | `ENV_NUMBER_SPECS[key]?.default` → `ENV_NUMBER_SPECS[key].default` | cannot matter: equivalent: the function is private and called once, with the literal key EXIT_GATE_SELL_GAS_BUFFER that exists in ENV_NUMBER_SPECS; were the key gone, both forms throw at load | 28-48 |
| affordability.ts:28:9 | survived | ConditionalExpression | `typeof d !== 'number'` → `false` | caught by `test/realpath/modules/preflight/exitAffordability.test.ts` › "refuses to load when EXIT_GATE_SELL_GAS_BUFFER has no numeric default (never a made-up multiplier)" | 28-48 |
| affordability.ts:28:48 | no coverage | StringLiteral | `` `affordability: ${key} has no numeric default in ENV_NUMBER_SPECS` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-48 |
| affordability.ts:40:23 | survived | StringLiteral | `'docs/operations/going-live.md'` → `""` | caught by `test/realpath/modules/preflight/exitAffordability.test.ts` › "Test 3b (fail closed on RPC error): a fee read that throws REFUSES" | 28-48 |
| affordability.ts:240:24 | survived | StringLiteral | `'entry-exit-affordability'` → `""` | caught by `test/realpath/modules/preflight/exitAffordability.test.ts` › "Test 3b (fail closed on RPC error): a fee read that throws REFUSES" | 28-48 |

## gasMath

`src/submission/mev/gasMath.ts`, 274 mutants: 166 killed, 0 timeout, 82 survived, 26 no coverage. Score 60.58 (of covered: 66.94). 87 of 108 rows need a test. Owning plan: 28-49.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| gasMath.ts:24:21 | survived | StringLiteral | `'FEE_MARKET_UNAVAILABLE'` → `""` | cannot matter: nothing in src/ or scripts/ reads this code value; callers use instanceof | 28-49 |
| gasMath.ts:28:21 | survived | StringLiteral | `'FeeMarketUnavailableError'` → `""` | cannot matter: nothing in src/ or scripts/ reads this error name; callers use instanceof | 28-49 |
| gasMath.ts:48:21 | survived | StringLiteral | `'GasPriceCeilingError'` → `""` | cannot matter: nothing in src/ or scripts/ reads this error name; callers use instanceof | 28-49 |
| gasMath.ts:59:59 | survived | StringLiteral | `'ANTIRUG_'` → `""` | needs a test | 28-49 |
| gasMath.ts:61:9 | survived | ConditionalExpression | `typeof wei !== 'bigint' \|\| wei <= 0n` → `false` | needs a test | 28-49 |
| gasMath.ts:61:9 | survived | LogicalOperator | `typeof wei !== 'bigint' \|\| wei <= 0n` → `typeof wei !== 'bigint' && wei <= 0n` | needs a test | 28-49 |
| gasMath.ts:61:9 | survived | ConditionalExpression | `typeof wei !== 'bigint'` → `false` | needs a test | 28-49 |
| gasMath.ts:61:36 | survived | ConditionalExpression | `wei <= 0n` → `false` | needs a test | 28-49 |
| gasMath.ts:61:36 | survived | EqualityOperator | `wei <= 0n` → `wei < 0n` | needs a test | 28-49 |
| gasMath.ts:61:47 | no coverage | BlockStatement | `` { throw new Error(`The total gas-price ceiling ${knob} is not configured on … send is priced without it`); } `` → `{}` | needs a test | 28-49 |
| gasMath.ts:62:25 | no coverage | StringLiteral | `` `The total gas-price ceiling ${knob} is not configured on ${chain.name} (th …  no send is priced without it` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-49 |
| gasMath.ts:86:18 | survived | ConditionalExpression | `market.kind === 'eip1559'` → `true` | needs a test | 28-49 |
| gasMath.ts:86:18 | survived | ConditionalExpression | `market.kind === 'eip1559'` → `false` | needs a test | 28-49 |
| gasMath.ts:86:18 | survived | EqualityOperator | `market.kind === 'eip1559'` → `market.kind !== 'eip1559'` | needs a test | 28-49 |
| gasMath.ts:86:34 | survived | StringLiteral | `'eip1559'` → `""` | needs a test | 28-49 |
| gasMath.ts:86:46 | survived | StringLiteral | `'base fee'` → `""` | needs a test | 28-49 |
| gasMath.ts:86:59 | survived | StringLiteral | `'gas price'` → `""` | needs a test | 28-49 |
| gasMath.ts:87:21 | survived | ConditionalExpression | `leg === 'buy'` → `true` | needs a test | 28-49 |
| gasMath.ts:87:21 | survived | ConditionalExpression | `leg === 'buy'` → `false` | needs a test | 28-49 |
| gasMath.ts:87:21 | survived | EqualityOperator | `leg === 'buy'` → `leg !== 'buy'` | needs a test | 28-49 |
| gasMath.ts:87:29 | survived | StringLiteral | `'buy'` → `""` | needs a test | 28-49 |
| gasMath.ts:87:37 | survived | StringLiteral | `'buy'` → `""` | needs a test | 28-49 |
| gasMath.ts:87:45 | survived | ConditionalExpression | `leg === 'sell'` → `true` | needs a test | 28-49 |
| gasMath.ts:87:45 | survived | ConditionalExpression | `leg === 'sell'` → `false` | needs a test | 28-49 |
| gasMath.ts:87:45 | survived | EqualityOperator | `leg === 'sell'` → `leg !== 'sell'` | needs a test | 28-49 |
| gasMath.ts:87:53 | survived | StringLiteral | `'sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:87:62 | survived | StringLiteral | `'sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:87:71 | survived | StringLiteral | `'anti-rug sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:89:9 | survived | StringLiteral | `` `*${legText === 'buy' ? 'Buy' : legText === 'sell' ? 'Sell' : 'Anti-rug sel … its(priceWei, 'gwei')} gwei) ` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:89:13 | survived | ConditionalExpression | `legText === 'buy'` → `true` | needs a test | 28-49 |
| gasMath.ts:89:13 | survived | ConditionalExpression | `legText === 'buy'` → `false` | needs a test | 28-49 |
| gasMath.ts:89:13 | survived | EqualityOperator | `legText === 'buy'` → `legText !== 'buy'` | needs a test | 28-49 |
| gasMath.ts:89:25 | survived | StringLiteral | `'buy'` → `""` | needs a test | 28-49 |
| gasMath.ts:89:33 | survived | StringLiteral | `'Buy'` → `""` | needs a test | 28-49 |
| gasMath.ts:89:41 | survived | ConditionalExpression | `legText === 'sell'` → `true` | needs a test | 28-49 |
| gasMath.ts:89:41 | survived | ConditionalExpression | `legText === 'sell'` → `false` | needs a test | 28-49 |
| gasMath.ts:89:41 | survived | EqualityOperator | `legText === 'sell'` → `legText !== 'sell'` | needs a test | 28-49 |
| gasMath.ts:89:53 | survived | StringLiteral | `'sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:89:62 | survived | StringLiteral | `'Sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:89:71 | survived | StringLiteral | `'Anti-rug sell'` → `""` | needs a test | 28-49 |
| gasMath.ts:90:9 | survived | StringLiteral | `` `is above the ${legText}'s total gas-price ceiling ${knob} (${formatUnits(c …  nothing was signed or sent. ` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:91:9 | survived | StringLiteral | `` `It is tried again when gas falls; raise ${knob} only if a spike like this is worth paying.` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:104:9 | survived | ConditionalExpression | `opts.alert` → `true` | needs a test | 28-49 |
| gasMath.ts:107:28 | no coverage | BlockStatement | `{ sink.error({ op: 'mev.fee.total-ceiling', chain: ctx.chain.name, err: ale … l alert could not be sent'); }` → `{}` | needs a test | 28-49 |
| gasMath.ts:108:24 | no coverage | ObjectLiteral | `{ op: 'mev.fee.total-ceiling', chain: ctx.chain.name, err: alertErr }` → `{}` | needs a test | 28-49 |
| gasMath.ts:108:30 | no coverage | StringLiteral | `'mev.fee.total-ceiling'` → `""` | needs a test | 28-49 |
| gasMath.ts:108:95 | no coverage | StringLiteral | `'Gas-price ceiling refusal alert could not be sent'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| gasMath.ts:127:47 | survived | EqualityOperator | `fee.gasPrice < ceilingWei` → `fee.gasPrice <= ceilingWei` | cannot matter: equivalent: the two sides differ only when the gas price equals the ceiling, and then both branches give that same value | 28-49 |
| gasMath.ts:128:26 | survived | EqualityOperator | `fee.maxFeePerGas < ceilingWei` → `fee.maxFeePerGas <= ceilingWei` | cannot matter: equivalent: the two sides differ only when maxFeePerGas equals the ceiling, and then both branches give that same value | 28-49 |
| gasMath.ts:129:50 | survived | EqualityOperator | `fee.maxPriorityFeePerGas < maxFeePerGas` → `fee.maxPriorityFeePerGas <= maxFeePerGas` | cannot matter: equivalent: the two sides differ only when the priority fee equals maxFeePerGas, and then both branches give that same value | 28-49 |
| gasMath.ts:146:92 | survived | StringLiteral | `` `fee data (${ctx.chain.name})` `` → `` `` `` | cannot matter: only the label withTimeout puts in its timeout error text | 28-49 |
| gasMath.ts:151:22 | survived | EqualityOperator | `nodePriority < tipCeilingWei` → `nodePriority <= tipCeilingWei` | cannot matter: equivalent: the two sides differ only when the node's priority fee equals the tip ceiling, and then both branches give that same value | 28-49 |
| gasMath.ts:152:9 | survived | ConditionalExpression | `priority < nodePriority` → `true` | needs a test | 28-49 |
| gasMath.ts:152:9 | survived | EqualityOperator | `priority < nodePriority` → `priority <= nodePriority` | needs a test | 28-49 |
| gasMath.ts:155:13 | survived | StringLiteral | `"Public send: the node's suggested priority fee is above the leg's tip ceiling; capped to it"` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| gasMath.ts:189:13 | survived | StringLiteral | `` `check the chain's RPC (${op === 'mev.fee.basefee-unavailable' ? 'an EIP-15 … 'eth_gasPrice must answer'}).` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:189:39 | survived | ConditionalExpression | `op === 'mev.fee.basefee-unavailable'` → `true` | needs a test | 28-49 |
| gasMath.ts:189:39 | survived | ConditionalExpression | `op === 'mev.fee.basefee-unavailable'` → `false` | needs a test | 28-49 |
| gasMath.ts:189:39 | survived | EqualityOperator | `op === 'mev.fee.basefee-unavailable'` → `op !== 'mev.fee.basefee-unavailable'` | needs a test | 28-49 |
| gasMath.ts:189:46 | survived | StringLiteral | `'mev.fee.basefee-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:189:78 | survived | StringLiteral | `'an EIP-1559 chain must serve blocks with baseFeePerGas'` → `""` | needs a test | 28-49 |
| gasMath.ts:189:137 | no coverage | StringLiteral | `'eth_gasPrice must answer'` → `""` | needs a test | 28-49 |
| gasMath.ts:191:13 | survived | ConditionalExpression | `opts.alert` → `true` | needs a test | 28-49 |
| gasMath.ts:191:13 | survived | ConditionalExpression | `opts.alert` → `false` | needs a test | 28-49 |
| gasMath.ts:191:25 | no coverage | BlockStatement | `{ try { await opts.alert(msg); } catch (alertErr) { sink.error({ op, chain: … alert could not be sent'); } }` → `{}` | needs a test | 28-49 |
| gasMath.ts:192:17 | no coverage | BlockStatement | `{ await opts.alert(msg); }` → `{}` | needs a test | 28-49 |
| gasMath.ts:194:32 | no coverage | BlockStatement | `{ sink.error({ op, chain: ctx.chain.name, err: alertErr }, 'Fee-read refusal alert could not be sent'); }` → `{}` | needs a test | 28-49 |
| gasMath.ts:195:28 | no coverage | ObjectLiteral | `{ op, chain: ctx.chain.name, err: alertErr }` → `{}` | needs a test | 28-49 |
| gasMath.ts:195:74 | no coverage | StringLiteral | `'Fee-read refusal alert could not be sent'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| gasMath.ts:203:81 | survived | ArrayDeclaration | `[]` → `["Stryker was here"]` | needs a test | 28-49 |
| gasMath.ts:203:97 | survived | StringLiteral | `` `eth_gasPrice (${ctx.chain.name})` `` → `` `` `` | cannot matter: only the label withTimeout puts in its timeout error text | 28-49 |
| gasMath.ts:204:23 | no coverage | BlockStatement | `` { return refuse('mev.fee.gasprice-unavailable', `eth_gasPrice failed (${err … sage : String(err)})`, err); } `` → `{}` | needs a test | 28-49 |
| gasMath.ts:205:27 | no coverage | StringLiteral | `'mev.fee.gasprice-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:205:59 | no coverage | StringLiteral | `` `eth_gasPrice failed (${err instanceof Error ? err.message : String(err)})` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:210:23 | no coverage | BlockStatement | `` { return refuse('mev.fee.gasprice-unavailable', `eth_gasPrice answered a non-number (${String(raw)})`, err); } `` → `{}` | needs a test | 28-49 |
| gasMath.ts:211:27 | no coverage | StringLiteral | `'mev.fee.gasprice-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:211:59 | no coverage | StringLiteral | `` `eth_gasPrice answered a non-number (${String(raw)})` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:213:13 | survived | ConditionalExpression | `gasPriceWei < 0n` → `false` | needs a test | 28-49 |
| gasMath.ts:213:13 | survived | EqualityOperator | `gasPriceWei < 0n` → `gasPriceWei <= 0n` | needs a test | 28-49 |
| gasMath.ts:213:45 | no coverage | StringLiteral | `'mev.fee.gasprice-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:213:77 | no coverage | StringLiteral | `` `eth_gasPrice answered a negative value (${gasPriceWei})` `` → `` `` `` | needs a test | 28-49 |
| gasMath.ts:218:89 | survived | StringLiteral | `` `latest block base fee (${ctx.chain.name})` `` → `` `` `` | cannot matter: only the label withTimeout puts in its timeout error text | 28-49 |
| gasMath.ts:222:9 | survived | ConditionalExpression | `!block` → `false` | needs a test | 28-49 |
| gasMath.ts:222:31 | no coverage | StringLiteral | `'mev.fee.basefee-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:222:62 | no coverage | StringLiteral | `'the node answered no latest block'` → `""` | needs a test | 28-49 |
| gasMath.ts:250:18 | survived | ArithmeticOperator | `(BigInt(1) << BigInt(255)) - BigInt(1)` → `(BigInt(1) << BigInt(255)) + BigInt(1)` | needs a test | 28-49 |
| gasMath.ts:251:18 | survived | StringLiteral | `'0x'` → `""` | cannot matter: equivalent: ethers accepts an address without 0x; the serialized transaction was compared and is byte-identical | 28-49 |
| gasMath.ts:252:128 | survived | ArrayDeclaration | `[addr, addr]` → `[]` | needs a test | 28-49 |
| gasMath.ts:253:29 | survived | ObjectLiteral | `{ type: 2, chainId, nonce: 0xffffffff, maxPriorityFeePerGas: BigInt('0xffff … , to: addr, value: 0n, data, }` → `{}` | needs a test | 28-49 |
| gasMath.ts:257:38 | survived | StringLiteral | `'0xffffffffffff'` → `""` | needs a test | 28-49 |
| gasMath.ts:282:18 | survived | LogicalOperator | `opts.logSink ?? log` → `opts.logSink && log` | needs a test | 28-49 |
| gasMath.ts:284:97 | survived | StringLiteral | `` `network (${ctx.chain.name})` `` → `` `` `` | cannot matter: only the label withTimeout puts in its timeout error text | 28-49 |
| gasMath.ts:286:106 | survived | StringLiteral | `` `L1 data fee (${ctx.chain.name})` `` → `` `` `` | cannot matter: only the label withTimeout puts in its timeout error text | 28-49 |
| gasMath.ts:290:94 | survived | StringLiteral | `'shared'` → `""` | cannot matter: only the role field of a log line: contractRead.ts branches on 'optional' and 'candidate' alone, so an empty role acts as 'shared' | 28-49 |
| gasMath.ts:294:21 | survived | MethodExpression | `(err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? … ) : String(err)).slice(0, 160)` → `err instanceof Error ? (err as { shortMessage?: string; }).shortMessage ?? err.message : String(err)` | needs a test | 28-49 |
| gasMath.ts:294:46 | survived | LogicalOperator | `(err as { shortMessage?: string }).shortMessage ?? err.message` → `(err as { shortMessage?: string; }).shortMessage && err.message` | needs a test | 28-49 |
| gasMath.ts:297:13 | survived | StringLiteral | `'The buy is refused rather than ignoring the fee (fail closed); check the chain RPC.'` → `""` | needs a test | 28-49 |
| gasMath.ts:299:13 | survived | ConditionalExpression | `opts.alert` → `true` | needs a test | 28-49 |
| gasMath.ts:302:32 | no coverage | BlockStatement | `{ sink.error({ op: 'mev.fee.l1fee-unavailable', chain: ctx.chain.name, err: … l alert could not be sent'); }` → `{}` | needs a test | 28-49 |
| gasMath.ts:303:28 | no coverage | ObjectLiteral | `{ op: 'mev.fee.l1fee-unavailable', chain: ctx.chain.name, err: alertErr }` → `{}` | needs a test | 28-49 |
| gasMath.ts:303:34 | no coverage | StringLiteral | `'mev.fee.l1fee-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:303:103 | no coverage | StringLiteral | `'L1-fee refusal alert could not be sent'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| gasMath.ts:306:45 | survived | StringLiteral | `'mev.fee.l1fee-unavailable'` → `""` | needs a test | 28-49 |
| gasMath.ts:436:28 | survived | ConditionalExpression | `desiredPriorityFeeWei > ceilingWei` → `false` | needs a test | 28-49 |
| gasMath.ts:436:28 | survived | EqualityOperator | `desiredPriorityFeeWei > ceilingWei` → `desiredPriorityFeeWei >= ceilingWei` | cannot matter: equivalent: the two sides differ only when the desired fee equals the ceiling, and then both branches give that same value | 28-49 |
| gasMath.ts:455:27 | survived | ConditionalExpression | `buyGasLimit <= 0n` → `false` | needs a test | 28-49 |
| gasMath.ts:455:27 | survived | EqualityOperator | `buyGasLimit <= 0n` → `buyGasLimit < 0n` | needs a test | 28-49 |
| gasMath.ts:461:28 | survived | EqualityOperator | `ceilingClamped < affordabilityBoundWei` → `ceilingClamped <= affordabilityBoundWei` | cannot matter: equivalent: the two sides differ only when the clamped fee equals the affordability bound, and then both branches give that same value | 28-49 |

## strategyMath

`src/exit/strategyMath.ts`, 180 mutants: 109 killed, 0 timeout, 50 survived, 21 no coverage. Score 60.56 (of covered: 68.55). 67 of 71 rows needed a test; 28-49 closed them.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| strategyMath.ts:127:13 | survived | ConditionalExpression | `this.samples.length < this.minSamples` → `false` | caught by `test/unit/exitEngine.test.ts` › "computes from exactly the minimum number of samples on, and gives 1.0 for prices of 0" | 28-49 |
| strategyMath.ts:127:13 | survived | EqualityOperator | `this.samples.length < this.minSamples` → `this.samples.length <= this.minSamples` | caught by `test/unit/exitEngine.test.ts` › "computes from exactly the minimum number of samples on, and gives 1.0 for prices of 0" | 28-49 |
| strategyMath.ts:130:13 | survived | ConditionalExpression | `mean === 0` → `false` | caught by `test/unit/exitEngine.test.ts` › "computes from exactly the minimum number of samples on, and gives 1.0 for prices of 0" | 28-49 |
| strategyMath.ts:154:17 | survived | ConditionalExpression | `Array.isArray(parsed)` → `true` | caught by `test/unit/exitEngine.test.ts` › "restores the newest samples up to the limit, and none from a stored value that is not a list" | 28-49 |
| strategyMath.ts:155:35 | survived | MethodExpression | `parsed.slice(-maxSamples)` → `parsed` | caught by `test/unit/exitEngine.test.ts` › "restores the newest samples up to the limit, and none from a stored value that is not a list" | 28-49 |
| strategyMath.ts:175:9 | survived | EqualityOperator | `ageMs <= 0` → `ageMs < 0` | cannot matter: equivalent: at age 0 the last line gives 1 - 0/window = 1, the same value (the window is the constant 30 minutes, no caller passes one) | 28-49 |
| strategyMath.ts:176:9 | survived | EqualityOperator | `ageMs >= windowMs` → `ageMs > windowMs` | cannot matter: equivalent: at age = window the last line gives 1 - 1 = 0, the same value (the window is the constant 30 minutes, no caller passes one) | 28-49 |
| strategyMath.ts:201:118 | survived | EqualityOperator | `priceMultiple >= tier.multiple` → `priceMultiple > tier.multiple` | caught by `test/unit/exitEngine.test.ts` › "returns a tier at exactly its multiple" | 28-49 |
| strategyMath.ts:238:9 | survived | ConditionalExpression | `state.ref?.kind === 'intent'` → `false` | caught by `test/unit/exitEngine.test.ts` › "refuses to serialize a position known only by its buy intent" | 28-49 |
| strategyMath.ts:238:29 | survived | StringLiteral | `'intent'` → `""` | caught by `test/unit/exitEngine.test.ts` › "refuses to serialize a position known only by its buy intent" | 28-49 |
| strategyMath.ts:238:55 | no coverage | StringLiteral | `` `serializeExitState: ${positionKey(state.ref)} has no trades row, so it has no exit_state row` `` → `` `` `` | cannot matter: only the wording of a thrown error; nothing parses it and the refusal is the same | 28-49 |
| strategyMath.ts:241:37 | survived | LogicalOperator | `state.extraCompletedTargets ?? []` → `state.extraCompletedTargets && []` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:244:13 | survived | ConditionalExpression | `tier` → `true` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:256:24 | survived | ConditionalExpression | `state.tokenDecimals === undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:256:24 | survived | ConditionalExpression | `state.tokenDecimals === undefined` → `false` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:256:24 | survived | EqualityOperator | `state.tokenDecimals === undefined` → `state.tokenDecimals !== undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:257:21 | survived | ConditionalExpression | `state.sellTaxBps === undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:257:21 | survived | ConditionalExpression | `state.sellTaxBps === undefined` → `false` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:257:21 | survived | EqualityOperator | `state.sellTaxBps === undefined` → `state.sellTaxBps !== undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:272:73 | no coverage | StringLiteral | `'[]'` → `""` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:275:121 | survived | ArrayDeclaration | `[]` → `["Stryker was here"]` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:276:13 | survived | ConditionalExpression | `Array.isArray(parsed)` → `true` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:281:9 | survived | ConditionalExpression | `row.tiers_legacy === 1` → `false` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:10 | survived | LogicalOperator | `(row.partial_tiers_completed_targets === null \|\| row.partial_tiers_complete … legacyTierList.trim() !== '[]'` → `row.partial_tiers_completed_targets === null \|\| row.partial_tiers_completed … legacyTierList.trim() !== '[]'` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:11 | survived | ConditionalExpression | `row.partial_tiers_completed_targets === null \|\| row.partial_tiers_completed_targets === undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:59 | survived | ConditionalExpression | `row.partial_tiers_completed_targets === undefined` → `false` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:59 | survived | EqualityOperator | `row.partial_tiers_completed_targets === undefined` → `row.partial_tiers_completed_targets !== undefined` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:113 | survived | ConditionalExpression | `legacyTierList.trim() !== '[]'` → `true` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:113 | survived | MethodExpression | `legacyTierList.trim()` → `legacyTierList` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:282:139 | survived | StringLiteral | `'[]'` → `""` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:285:9 | survived | ConditionalExpression | `!tiersLegacy` → `true` | caught by `test/unit/exitEngine.test.ts` › "suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row" | 28-49 |
| strategyMath.ts:290:17 | survived | CallExpression | `matched.add(key);` → `;` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:294:35 | survived | MethodExpression | `storedTargets.filter((t) => !matched.has(t))` → `storedTargets` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:294:56 | survived | ArrowFunction | `(t) => !matched.has(t)` → `() => undefined` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:294:63 | survived | BooleanLiteral | `!matched.has(t)` → `matched.has(t)` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:300:28 | survived | ConditionalExpression | `row.trailing_activated === 1` → `true` | caught by `test/unit/exitEngine.test.ts` › "keeps a sold target that is no longer configured, both when stored and when restored" | 28-49 |
| strategyMath.ts:312:13 | survived | ConditionalExpression | `row.token_decimals !== null && row.token_decimals !== undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:13 | survived | ConditionalExpression | `row.token_decimals !== null && row.token_decimals !== undefined` → `false` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:13 | survived | LogicalOperator | `row.token_decimals !== null && row.token_decimals !== undefined` → `row.token_decimals !== null \|\| row.token_decimals !== undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:13 | survived | ConditionalExpression | `row.token_decimals !== null` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:13 | survived | EqualityOperator | `row.token_decimals !== null` → `row.token_decimals === null` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:44 | survived | ConditionalExpression | `row.token_decimals !== undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:44 | survived | EqualityOperator | `row.token_decimals !== undefined` → `row.token_decimals === undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:312:79 | survived | ObjectLiteral | `{ tokenDecimals: row.token_decimals }` → `{}` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:13 | survived | ConditionalExpression | `row.sell_tax_bps !== null && row.sell_tax_bps !== undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:13 | survived | ConditionalExpression | `row.sell_tax_bps !== null && row.sell_tax_bps !== undefined` → `false` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:13 | survived | LogicalOperator | `row.sell_tax_bps !== null && row.sell_tax_bps !== undefined` → `row.sell_tax_bps !== null \|\| row.sell_tax_bps !== undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:13 | survived | ConditionalExpression | `row.sell_tax_bps !== null` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:13 | survived | EqualityOperator | `row.sell_tax_bps !== null` → `row.sell_tax_bps === null` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:42 | survived | ConditionalExpression | `row.sell_tax_bps !== undefined` → `true` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:42 | survived | EqualityOperator | `row.sell_tax_bps !== undefined` → `row.sell_tax_bps === undefined` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:313:75 | survived | ObjectLiteral | `{ sellTaxBps: row.sell_tax_bps }` → `{}` | caught by `test/unit/exitEngine.test.ts` › "stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured" | 28-49 |
| strategyMath.ts:318:94 | no coverage | BlockStatement | `{ for (const t of targets) { const index = exitConfig.partialSellTiers.find … mpletedTargets ?? []), t]; } }` → `{}` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:319:30 | no coverage | BlockStatement | `{ const index = exitConfig.partialSellTiers.findIndex((tier) => tierTargetK … CompletedTargets ?? []), t]; }` → `{}` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:320:61 | no coverage | ArrowFunction | `(tier) => tierTargetKey(tier.multiple) === t` → `() => undefined` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:320:71 | no coverage | ConditionalExpression | `tierTargetKey(tier.multiple) === t` → `true` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:320:71 | no coverage | ConditionalExpression | `tierTargetKey(tier.multiple) === t` → `false` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:320:71 | no coverage | EqualityOperator | `tierTargetKey(tier.multiple) === t` → `tierTargetKey(tier.multiple) !== t` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:321:13 | no coverage | ConditionalExpression | `index >= 0` → `true` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:321:13 | no coverage | ConditionalExpression | `index >= 0` → `false` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:321:13 | no coverage | EqualityOperator | `index >= 0` → `index > 0` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:321:13 | no coverage | EqualityOperator | `index >= 0` → `index < 0` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:321:25 | no coverage | CallExpression | `state.completedTierIndices.add(index);` → `;` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:18 | no coverage | BooleanLiteral | `!(state.extraCompletedTargets ?? []).includes(t)` → `(state.extraCompletedTargets ?? []).includes(t)` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:18 | no coverage | ConditionalExpression | `!(state.extraCompletedTargets ?? []).includes(t)` → `true` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:18 | no coverage | ConditionalExpression | `!(state.extraCompletedTargets ?? []).includes(t)` → `false` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:20 | no coverage | LogicalOperator | `state.extraCompletedTargets ?? []` → `state.extraCompletedTargets && []` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:51 | no coverage | ArrayDeclaration | `[]` → `["Stryker was here"]` | cannot matter: equivalent: a target is a decimal string (tierTargetKey), so neither the empty list nor the mutated one contains it | 28-49 |
| strategyMath.ts:322:98 | no coverage | ArrayDeclaration | `[...(state.extraCompletedTargets ?? []), t]` → `[]` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:103 | no coverage | LogicalOperator | `state.extraCompletedTargets ?? []` → `state.extraCompletedTargets && []` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |
| strategyMath.ts:322:134 | no coverage | ArrayDeclaration | `[]` → `["Stryker was here"]` | caught by `test/unit/exitEngine.test.ts` › "marks a sold target by its configured tier, and keeps one that is not configured once" | 28-49 |

## sellFloor

`src/exit/sellFloor.ts`, 195 mutants: 116 killed, 0 timeout, 63 survived, 16 no coverage. Score 59.49 (of covered: 64.80). 66 of 79 rows need a test. Owning plan: 28-49.

| Place | Result | Mutator | Original → replacement | Class | Plan |
|---|---|---|---|---|---|
| sellFloor.ts:26:76 | survived | BlockStatement | `` { return `${chainName}:${positionKey(ref)}`; } `` → `{}` | needs a test | 28-49 |
| sellFloor.ts:27:12 | survived | StringLiteral | `` `${chainName}:${positionKey(ref)}` `` → `` `` `` | needs a test | 28-49 |
| sellFloor.ts:36:45 | survived | OptionalChaining | `liveExitStates.get(positionKey(position.ref))?.sellTaxBps` → `liveExitStates.get(positionKey(position.ref)).sellTaxBps` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | LogicalOperator | `measured !== undefined && Number.isInteger(measured) && measured >= 0 && measured < 10_000` → `measured !== undefined && Number.isInteger(measured) && measured >= 0 \|\| measured < 10_000` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | ConditionalExpression | `measured !== undefined && Number.isInteger(measured) && measured >= 0` → `true` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | LogicalOperator | `measured !== undefined && Number.isInteger(measured) && measured >= 0` → `measured !== undefined && Number.isInteger(measured) \|\| measured >= 0` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | ConditionalExpression | `measured !== undefined && Number.isInteger(measured)` → `true` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | LogicalOperator | `measured !== undefined && Number.isInteger(measured)` → `measured !== undefined \|\| Number.isInteger(measured)` | needs a test | 28-49 |
| sellFloor.ts:37:9 | survived | ConditionalExpression | `measured !== undefined` → `true` | cannot matter: equivalent: Number.isInteger(undefined) is false, so the next condition gives the same result | 28-49 |
| sellFloor.ts:37:65 | survived | ConditionalExpression | `measured >= 0` → `true` | needs a test | 28-49 |
| sellFloor.ts:37:82 | survived | ConditionalExpression | `measured < 10_000` → `true` | needs a test | 28-49 |
| sellFloor.ts:37:82 | survived | EqualityOperator | `measured < 10_000` → `measured <= 10_000` | needs a test | 28-49 |
| sellFloor.ts:40:9 | survived | ConditionalExpression | `!sellTaxAssumedLogged.has(key)` → `true` | needs a test | 28-49 |
| sellFloor.ts:41:9 | survived | CallExpression | `sellTaxAssumedLogged.add(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:50:13 | survived | StringLiteral | `'No measured sell tax for this position: its V2 sell floor is computed net  … sell tax the buy gate allowed'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:67:9 | survived | ConditionalExpression | `amount <= 0n` → `false` | needs a test | 28-49 |
| sellFloor.ts:67:9 | survived | EqualityOperator | `amount <= 0n` → `amount < 0n` | needs a test | 28-49 |
| sellFloor.ts:71:13 | survived | LogicalOperator | `dex.dexType === 'v3' && feeTier != null` → `dex.dexType === 'v3' \|\| feeTier != null` | needs a test | 28-49 |
| sellFloor.ts:71:13 | survived | ConditionalExpression | `dex.dexType === 'v3'` → `true` | needs a test | 28-49 |
| sellFloor.ts:71:37 | survived | ConditionalExpression | `feeTier != null` → `true` | needs a test | 28-49 |
| sellFloor.ts:78:23 | survived | StringLiteral | `'shared'` → `""` | cannot matter: only the role field of a log line: contractRead.ts branches on 'optional' and 'candidate' alone, so an empty role acts as 'shared' | 28-49 |
| sellFloor.ts:81:20 | survived | ConditionalExpression | `dex.dexType === 'v2'` → `true` | needs a test | 28-49 |
| sellFloor.ts:84:17 | survived | ConditionalExpression | `net <= 0n` → `false` | needs a test | 28-49 |
| sellFloor.ts:84:17 | survived | EqualityOperator | `net <= 0n` → `net < 0n` | needs a test | 28-49 |
| sellFloor.ts:91:23 | survived | StringLiteral | `'shared'` → `""` | cannot matter: only the role field of a log line: contractRead.ts branches on 'optional' and 'candidate' alone, so an empty role acts as 'shared' | 28-49 |
| sellFloor.ts:94:16 | no coverage | BlockStatement | `{ return null; }` → `{}` | cannot matter: equivalent: without the early return `out` stays undefined, `undefined > 0n` is false, and the next line returns the same null | 28-49 |
| sellFloor.ts:99:109 | survived | StringLiteral | `'The sell quote for the amount being sold failed'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:119:9 | survived | ConditionalExpression | `quote === null` → `false` | needs a test | 28-49 |
| sellFloor.ts:119:32 | survived | ObjectLiteral | `{ ok: false, cause: 'the sell quote for the amount being sold failed or was 0' }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:119:52 | survived | StringLiteral | `'the sell quote for the amount being sold failed or was 0'` → `""` | needs a test | 28-49 |
| sellFloor.ts:123:17 | no coverage | BlockStatement | `{ if (e instanceof FloorRefused) return { ok: false, cause: e.message }; throw e; }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:124:13 | no coverage | ConditionalExpression | `e instanceof FloorRefused` → `true` | needs a test | 28-49 |
| sellFloor.ts:124:13 | no coverage | ConditionalExpression | `e instanceof FloorRefused` → `false` | needs a test | 28-49 |
| sellFloor.ts:124:47 | no coverage | ObjectLiteral | `{ ok: false, cause: e.message }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:124:53 | no coverage | BooleanLiteral | `false` → `true` | needs a test | 28-49 |
| sellFloor.ts:136:9 | survived | ConditionalExpression | `quote === null` → `false` | needs a test | 28-49 |
| sellFloor.ts:136:32 | survived | ObjectLiteral | `{ ok: false, cause: 'the sell quote for the amount being sold failed or was 0' }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:136:52 | survived | StringLiteral | `'the sell quote for the amount being sold failed or was 0'` → `""` | needs a test | 28-49 |
| sellFloor.ts:141:17 | no coverage | BlockStatement | `{ if (e instanceof FloorRefused) return { ok: false, cause: e.message }; throw e; }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:142:13 | no coverage | ConditionalExpression | `e instanceof FloorRefused` → `true` | needs a test | 28-49 |
| sellFloor.ts:142:13 | no coverage | ConditionalExpression | `e instanceof FloorRefused` → `false` | needs a test | 28-49 |
| sellFloor.ts:142:47 | no coverage | ObjectLiteral | `{ ok: false, cause: e.message }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:142:53 | no coverage | BooleanLiteral | `false` → `true` | needs a test | 28-49 |
| sellFloor.ts:174:9 | survived | StringLiteral | `'Routine sell NOT sent: no usable floor (a routine sell never uses a 0 floo … luated again on the next poll'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:180:114 | no coverage | StringLiteral | `'live'` → `""` | needs a test | 28-49 |
| sellFloor.ts:180:123 | survived | StringLiteral | `'dry-run'` → `""` | needs a test | 28-49 |
| sellFloor.ts:186:13 | survived | StringLiteral | `'No usable sell quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit poll … outine sell is still not sent'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:191:17 | survived | StringLiteral | `` `The sell is still not sent and is retried every poll; a routine sell never … ain RPC and the token's pool.` `` → `` `` `` | needs a test | 28-49 |
| sellFloor.ts:213:19 | survived | ObjectLiteral | `{ token: tokenAddress, ...positionLogFields(ref), streak, baselined, op: 'exit.quote.null' }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:213:92 | survived | StringLiteral | `'exit.quote.null'` → `""` | needs a test | 28-49 |
| sellFloor.ts:213:113 | survived | StringLiteral | `'Price query returned null, skipping cycle'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:223:19 | survived | StringLiteral | `"Stop-loss, trailing and partial take-profit cannot trigger until a quote s … ain RPC and the token's pool."` → `""` | needs a test | 28-49 |
| sellFloor.ts:224:19 | survived | StringLiteral | `"The position has NO price baseline yet, so stop-loss, trailing and partial … ain RPC and the token's pool."` → `""` | needs a test | 28-49 |
| sellFloor.ts:229:95 | survived | BlockStatement | `{ const key = floorStateKey(ctx.chain.name, ref); const streak = probeNullS … l-quote streak is reset', ); }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:232:9 | survived | ConditionalExpression | `streak === undefined` → `true` | needs a test | 28-49 |
| sellFloor.ts:232:9 | survived | ConditionalExpression | `streak === undefined` → `false` | needs a test | 28-49 |
| sellFloor.ts:232:9 | survived | EqualityOperator | `streak === undefined` → `streak !== undefined` | needs a test | 28-49 |
| sellFloor.ts:233:5 | survived | CallExpression | `probeNullStreaks.delete(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:235:9 | survived | ObjectLiteral | `{ token: tokenAddress, ...positionLogFields(ref), afterPolls: streak, op: 'exit.quote.recovered' }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:235:83 | survived | StringLiteral | `'exit.quote.recovered'` → `""` | needs a test | 28-49 |
| sellFloor.ts:236:9 | survived | StringLiteral | `'A price quote again: the null-quote streak is reset'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:244:9 | survived | ConditionalExpression | `streak === undefined` → `false` | needs a test | 28-49 |
| sellFloor.ts:245:5 | survived | CallExpression | `noFloorStreaks.delete(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:248:9 | survived | StringLiteral | `'A usable sell quote again: the no-floor streak is reset'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:253:77 | survived | BlockStatement | `{ const key = floorStateKey(chainName, ref); noFloorStreaks.delete(key); pr … axAssumedLogged.delete(key); }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:255:5 | survived | CallExpression | `noFloorStreaks.delete(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:256:5 | survived | CallExpression | `probeNullStreaks.delete(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:257:5 | survived | CallExpression | `sellTaxAssumedLogged.delete(key);` → `;` | needs a test | 28-49 |
| sellFloor.ts:272:9 | survived | ConditionalExpression | `o.reason === 'anti-rug'` → `false` | needs a test | 28-49 |
| sellFloor.ts:272:22 | survived | StringLiteral | `'anti-rug'` → `""` | needs a test | 28-49 |
| sellFloor.ts:272:36 | survived | OptionalChaining | `o.ticket?.promoted` → `o.ticket.promoted` | needs a test | 28-49 |
| sellFloor.ts:274:9 | survived | ConditionalExpression | `antiRugPct <= o.slippagePct` → `false` | needs a test | 28-49 |
| sellFloor.ts:274:9 | survived | EqualityOperator | `antiRugPct <= o.slippagePct` → `antiRugPct < o.slippagePct` | needs a test | 28-49 |
| sellFloor.ts:276:9 | survived | ConditionalExpression | `!g.ok` → `false` | needs a test | 28-49 |
| sellFloor.ts:276:16 | no coverage | BlockStatement | `{ ctx.log.warn( { token: o.tokenAddress, ...positionLogFields(o.ref), from: … or is kept', ); return null; }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:278:13 | no coverage | ObjectLiteral | `{ token: o.tokenAddress, ...positionLogFields(o.ref), from: o.reason, cause … blic.upgrade-requote-failed' }` → `{}` | needs a test | 28-49 |
| sellFloor.ts:278:103 | no coverage | StringLiteral | `'exit.fallback.public.upgrade-requote-failed'` → `""` | needs a test | 28-49 |
| sellFloor.ts:279:13 | no coverage | StringLiteral | `'Public fallback upgraded to anti-rug, but its requote at the anti-rug slip … ed: the routine floor is kept'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
| sellFloor.ts:293:9 | survived | StringLiteral | `'Public fallback upgraded to anti-rug by an anti-rug exit of the same token: anti-rug floor and leg'` → `""` | cannot matter: only the human wording of a log line; its op and fields are unchanged | 28-49 |
