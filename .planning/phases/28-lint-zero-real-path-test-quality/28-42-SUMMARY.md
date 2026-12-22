---
phase: 28-lint-zero-real-path-test-quality
plan: 42
subsystem: typing / lint (src/)
tags: [noUncheckedIndexedAccess, no-unnecessary-condition, D-11, D-12, QUAL-07, QUAL-01]
status: complete
requires:
  - phase: 28-41
    provides: root program at 0 errors under --noUncheckedIndexedAccess; src/ lint-clean except the cond rule
provides:
  - noUncheckedIndexedAccess on in the root tsconfig.json (its own commit)
  - src/ at zero ESLint problems of every rule
  - src/infra/guardReads.ts (mayBeMissing, asUnknown, readNow), the D-11 reads a kept check goes through
affects: [28-43, 28-45]
actuals:
  tokens: 15700
  tasks: 3
  commits: 14
plan_head_before: f861a42db60f83e65ef9aee65332ed584c6691fe
plan_head_after: 0b81a87f6e2500373aad07b67b6fdf681d4d8b76
tech-stack:
  added: []
  patterns:
    - "A check the cond rule calls unnecessary keeps its code; its read goes through mayBeMissing (value from outside: RPC, library, DB row, untyped caller), asUnknown (literal comparison guarding a value outside its type) or readNow (a flag another task changes while this one awaits)"
key-files:
  created:
    - src/infra/guardReads.ts
  modified:
    - tsconfig.json
    - test/realpath/triage/AUD-BUY-030.test.ts
    - 52 files under src/ (anti-rug, api, app, chain, config, detection, execution, exit, infra, ops, safety, submission)
key-decisions:
  - "28-42: the blockTimeMs/confirmDepth fallbacks (19 sites) are removed on the proof of src/chain/registry.ts:308/348/350; src/submission/txSettle.ts:104 keeps its 12_000 because bloXroute and passthrough pass a chain whose blockTimeMs can be undefined"
  - "28-42: a value read from the database keeps its guard (mayBeMissing); a D-12 removal is made only where one JS line computes the value (registry.ts, pnl.ts:170)"
  - "28-42: no config exception was needed; eslint.config.mjs is unchanged"
requirements-completed: [QUAL-07]
duration: 19min
completed: 2026-12-22
---

# Phase 28 Plan 42: noUncheckedIndexedAccess on, src/ conditions clean Summary

The root flag went on in a commit that changes tsconfig.json alone. All 90 `no-unnecessary-condition` hits in src/ and the 6 template-literal hits the flag added are gone. Every check that guards a real case still runs as before: its read goes through `src/infra/guardReads.ts`. Fallbacks for values that are always set are removed only where the single line that sets them is named. src/ now reports zero ESLint problems.

## What was done

- **Task 1:** `"noUncheckedIndexedAccess": true` went into tsconfig.json, and `npm run typecheck` passes on all four compiler runs (commit 0393345f, which lists tsconfig.json only). After the flag, a separate typing commit (34a479de) changed AUD-BUY-030's reasoned `@ts-ignore TS2532` to `@ts-expect-error TS2532` and dropped its `ban-ts-comment` disable. The proof text is byte-identical. A fresh ESLint JSON for src/ gave the work list: 90 cond hits and 6 `restrict-template-expressions` hits (`string | undefined` from an index read).
- **Task 2 (money path):** anti-rug, execution, exit, safety and submission, one commit per folder. src/infra/concurrency had no hits.
- **Task 3 (rest of src/):** api, app, chain, config, detection, infra and ops, one commit per folder. `eslint src` exits 0.

## How each of the 90 hits was resolved

| Form | Hits | Where |
|---|---:|---|
| D-12 removal, proved by the single line that sets the value (table below) | 26 | blockTimeMs/confirmDepth ×19, unicrypt antiRug ×2, trades realized_pnl ×5 |
| Dead by the function's own earlier line (table below) | 9 | escape.ts ×1, bloxrouteCancel ×7, signals/rules ×1 |
| `mayBeMissing` (the check stays; the value can be missing at run time whatever its type says) | 32 | rugEvents ×2, publicleg receipt, deliberateRecord/snipeV2/snipeV3 `?? 'mev_bundle'`, submitBuyTx `!intent`, strategyMath legacy tiers, mudra/unicrypt bodies, bids ×6, flashbots.steps ×3, inclusion `!base`, reconcileConfig ×6, receiptDecoder ×2, positions tradeId, auth cookies, dexListener event, logger fd |
| `readNow` (a flag set by a callback or another task while this one waits) | 10 | httpPoll, partialSell ×2, emergencyJob ×2, dbUpgrade inTransaction, wsHealth, wsOwner ×3 |
| `asUnknown` (a literal check on a value from outside its type) | 5 | fullSell unknown-dex text, honeypot method, tokenSafety ×2, txManager ChainContext duck-type |
| `x === null \|\| x === undefined` written `x == null` (the same two values) | 6 | gasMath baseFeePerGas, positions held_token_units, positionDex dex_name, amounts ×2, antiRugGate |
| Type fix: the relay body cast now admits null | 2 | flashbotsBundle |
| Config exception | 0 | |

The 6 template hits now render the same text through `String(...)`: txSettle.steps.replace ×3, trades CSV date, config listAllowed, amounts ethNumberToWei.

## D-12 removals and their proof

| Removed | Proof (the single place that always sets it) |
|---|---|
| `ctx.chain.blockTimeMs ?? 12_000` → `ctx.chain.blockTimeMs` at app/resumeAntiRug.ts:192, app/resumeExit.ts:240, execution/buyFinality.ts:184, execution/buyState.ts:271, execution/closedRecords.ts:59, execution/deliberateRecord.ts:13, execution/intentArm.ts:369, execution/intents.ts:157, exit/attemptRecord.steps.ts:61, exit/attempts.ts:133, exit/fullSell.steps.record.ts:195, exit/reorg.ts:50, submission/txManager.ts:129 | src/chain/registry.ts:308 is the only place a ChainConfig is built; line 350 sets `blockTimeMs: template.blockTimeMs`, and every template sets it (src/chain/templates.ts:71, 137, 196, 255). Every ChainContext comes from createChainContext over a registry chain (src/app/orchestrator.ts:193). |
| `ctx.chain.confirmDepth ?? 3` → `ctx.chain.confirmDepth` at execution/deliberateRecord.ts:13, execution/intents.ts:96, exit/attemptRecord.steps.ts:45, exit/attempts.steps.ts:134, exit/fullSell.steps.record.ts:194, submission/txManager.ts:128 | src/chain/registry.ts:348 sets `confirmDepth: readChainEnvNumber(..., 'CONFIRM_DEPTH')`. It returns a number (default 3) and refuses a bad value. |
| `(ctx.chain.antiRug?.allowlistV2 ?? [])` → `ctx.chain.antiRug.allowlistV2` at safety/providers/unicrypt.ts:31 | src/chain/registry.ts:327 sets `antiRug: {...}`, and line 340 sets `allowlistV2: mergeAllowlist(...)` (src/chain/allowlists.ts:181, which always returns an array). |
| `t.realized_pnl !== null &&` / `!== null ? … : ''` at api/routes/trades.ts:73, 75, 143, 145, 159 | src/infra/db/pnl.ts:170 sets `realized_pnl: weiToEth(pnl)` in getPnL's one map. weiToEth (src/infra/amounts.ts:117) returns a number. |
| `perChain?.delete` → `perChain.delete` at anti-rug/escape.ts:73 | Line 69 sets `stillPending = perChain?.get(position) === pending`, and `pending` is an object, so stillPending is true only when perChain is set. perChain is a const. |
| `broadcast?.` → `broadcast.` at submission/mev/bloxrouteCancel.ts:40-49 | Lines 24-25 (`const record = broadcast?.onSigned; if (!record) return undefined;`) return before the callback exists unless broadcast is set. broadcast is a parameter that is never reassigned. |
| `allowlistHit ? 'safe' : 'unsafe'` → `'unsafe'` at anti-rug/signals/rules.ts:364 | Line 275 sets `const allowlistHit = false;` on the V3 path. |

Kept on purpose: src/submission/txSettle.ts:104 `ctx.chain.blockTimeMs ?? 12_000`. bloxroute.steps.ts:347 and passthrough.steps.ts:212 pass `{ ...chain, blockTimeMs: broadcast?.finality?.blockTimeMs }`, so the value there can really be undefined (the rule does not flag it).

## Guards kept as they are

Every guard the rule flagged still runs. Its read goes through a guardReads function, and no parameter type was widened. The money-path guards in this group: submitBuyTx's `!intent` refusal, the Flashbots missing-hash throw, the Flashbots nonce fallback, the replaced-error hash chain in bids, inclusion's `!base` return, reconcileConfig's no-tip-schedule throw, the receipt gasPrice-null path, txManager's ChainContext duck-type throw, partialSell's yield and approval checks, httpPoll's shutdown check, the honeypot `bad-method` refusal and the unknown lock-provider throw. No money-path guard was added.

## Checks run (each once)

- Typecheck: `npm run typecheck` exited 0 after the flag and after each task. An earlier root-only `tsc7` run found the String() type issue, which was then fixed.
- ESLint: the Task 2 folders exited 0. All of `src` with `--max-warnings=0` exited 0. AUD-BUY-030 is clean with the cond rule off; its cond hits belong to 28-43.
- Tests:
  - AUD-BUY-030: 2/2.
  - Task 2: realpath characterization, nonceLock.test.ts and modules/safety/isLiquidityLockedForChain.test.ts, 22 files, 332/332.
  - Task 3: realpath ordering, wsOwner.test.ts, characterization/controlRoutes.test.ts and modules/api/positions*.test.ts, 7 files, 36/36. Integration dbUpgrade, api/trades and api/auth, 25/25. Unit emergencyJob, 9/9.
- Register: `node .planning/audit/tools/check.ts --stage phase24 --through-wave D` gave `RESULT PASS fail=0 pending=0 warn=0`.
- Acceptance:
  - `grep -rnE "@ts-(ignore|expect-error)|(c8|v8|istanbul) ignore|eslint-disable" src` finds nothing.
  - `git diff --stat a745c2bf..HEAD -- test/realpath/recordings` is empty.
  - `grep -c noUncheckedIndexedAccess tsconfig.json` gives 1.
  - The flag commit lists tsconfig.json only.

## Deviations from Plan

- **[Rule 3 - Blocking] The flag also produced 6 `restrict-template-expressions` hits in src/.** Index reads in template text became `string | undefined`. Each now renders through `String(...)`, which gives the same text as before. Each change is in its folder's commit.
- **The orchestrator named one more commit (AUD-BUY-030 directive swap).** It is made after the flag commit, so the flag commit still changes tsconfig.json only.
- **Line numbers moved.** The plan cites registry.ts:345/347; the setters are now at 348/350 after earlier plans, and the proofs cite the current lines.

No trading-behavior change, no rail change, no new finding. No gate or checker script changed.

## Known Stubs

None.

## Self-Check: PASSED

- src/infra/guardReads.ts and this SUMMARY exist.
- All 14 commits are on HEAD: 0393345f, 34a479de, e2ac3b42, 379c0f48, cdea27e4, 6f7f2c07, 2f9535d8, 4c1f4c08, 99f3b115, 2547bd79, b744b19a, a5ca26c8, 6c4522ad, 0b81a87f.
