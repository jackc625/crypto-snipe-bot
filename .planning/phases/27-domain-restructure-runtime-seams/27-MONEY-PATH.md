# Phase 27: the money-path list (AC-15, OD-12)

**Status:** approved by the operator on 2026-12-17 (D-39 in 27-CONTEXT.md; the AC-15 checkpoint, 27-23 Task 3). The approved list is the one committed in `451051af`, unchanged: all four gray-zone functions (`controlRoutes`, `dispatchAntiRugExit`, `scheduleConfirmBlocksGate`, `delegatesOnlyToImplementationSlot`) count as money-path, and all 31 not-reachable ids are accepted with their reasons. The AC16 lines below are the approved list that 27-24's AC-16 check compares against. Amended 2026-12-17 by D-40: 91 ids added from 27-24; record 27-24-UNREACHABLE.md. (The operator accepted all of 27-24's not-reachable candidates, 93 ids on 21 AC16 lines; 2 of them, `submitWithReconciliation` 137:8 and 145:8, are pinned instead by adding `test/realpath/characterization/bloxrouteStrategy.test.ts` to that line's `pins=`, so 91 ids, 87 distinct source points, were added to the `unreachable=` lists. Only the `unreachable=` tokens changed; function, file and span are as approved in `451051af`. The per-id tables further down are 27-23's derivation and are not rewritten; the reason for each added id is in 27-24-UNREACHABLE.md.)

Written by plan 27-23 at commit `2404abd2` (the lock-token refactor). Code paths and line numbers are those of that commit.

## What this document decides

Phase 27 breaks up every function longer than 120 code lines (OD-12, ruled "decompose", D-24). A function that handles money is broken up only under extra proof:

- **Money-path function (AC-15):** a function over 120 code lines that signs, submits or settles a transaction, decides a buy, a sell or an approval, or runs while the wallet's nonce lock (`withNonceLock`) or a token's sell lock is held. A function on both a money path and a non-money path counts as money-path.
- **Lock its helpers need (D-03):** when a money-path function is broken up, the small helper functions taken out of it must still run under the same lock as before. Since commit `2404abd2` holding a lock is a type: `withNonceLock` hands its body a `NonceLockHeld` value (the "nonce token"), and taking a token's sell lock returns a `SellLockHeld` value (the "sell-lock token"). A helper that needs a lock takes the token as a parameter, so a call from outside the lock does not compile. "Fence only" means the helper needs no lock; it is only kept private to its function's folder (the D-36 `.steps` fence).
- **Branch coverage (AC-16):** before a function is broken up, the real-path tests (the suite that runs the bot's real code against a simulated chain) must run every branch of it, except the branches listed here as not reachable by those tests, each with its reason. 27-24 writes the missing tests ("gaps"); it compares against the `AC16` lines below.

The operator approves, in one answer: the money-path verdicts (including the four gray-zone functions), the lock each function's helpers need, and every branch listed as not reachable with its reason.

## The numbers in short

- **29 functions over 120 code lines** (the same 29 as SPEC and RESEARCH), plus the `ChainWsOwner` class file (over 400 lines, no function over 120).
- **19 money-path**, **4 gray-zone** (recommended: money-path), **6 not money-path**.
- **Locks:** 4 functions need both tokens for their helpers (`fullSellLocked`, `executePartialSell` and the two public fallback sells); 8 need the nonce token (`settleUnderLock`, `submitWithReconciliation`, the three relay strategies' `sendTransaction`, `signAndSubmit`, `signAndSettle`, `settleOpenNonce`); `deliberateBuyBody` needs the nonce token inside its two locked bodies and the fence elsewhere; the other 10 money-path and gray functions need the fence only.
- **Coverage, one real-path run:** 303 test files, 1,069 tests, all passed. Over the 23 money-path and gray functions, **491 distinct uncovered branch points**: **31 not reachable by the harness** (listed below with reasons, 6 kinds) and **460 reachable**, which 27-24 must cover with new real-path tests (372 of them in the 19 money-path functions, 88 in the four gray ones). Many share one scenario (for example one reorg test reaches several points of the same finality handler).

## The list

| # | Function (as check-sizes names it) | Domain path : lines | Code lines | Money-path? | Real-path branch coverage (one run) | Why | Lock its helpers need (D-03), verified by reading | Break-up plan |
|---|---|---|---:|---|---|---|---|---|
| 1 | `fullSellLocked` | `src/exit/fullSell.ts:318-1353` | 717 | yes | 233/290 branches (80%), 52 uncovered ids; pinned by 27-24: 298/314 branch arms and nested functions, 16 uncovered (the 6 approved, 10 not-reachable candidates back to the operator) | Sells the whole position: approval, private sell ladder, public fallback, close; runs with the token's sell lock held (its caller `executeFullSell` takes it, and since 2404abd2 passes the token in) | **both**: sell-lock token for every helper (it all runs under the sell lock); nonce token too for helpers inside its two `withNonceLock` bodies (approval at :605, swap at :628). Fence only for the finality handler `onSellFinality` (:418), which runs at the confirmation depth after both locks are gone | 27-29 |
| 2 | `settleUnderLock` | `src/submission/txSettle.ts:147-873` | 619 | yes | 216/268 branches (81%), 53 uncovered ids; pinned by 27-24: 304/315 branch arms and nested functions, 11 uncovered (the 3 approved, 8 not-reachable candidates back to the operator) | Settles a signed buy, sell or approval: waits for inclusion, replaces or cancels, signs replacements (census SIG-071) | **nonce token**. Every caller holds the wallet's nonce lock (deliberate buy, sell tx, private approval, passthrough and bloXroute settles; all census sites `locked`). It never holds the sell lock itself (buys use it too) | 27-27 |
| 3 | `submitWithReconciliation` | `src/submission/mev/reconciliation.ts:106-737` | 469 | yes | 147/184 branches (80%), 36 uncovered ids; pinned by 27-24: 189/194 branch arms and nested functions, 5 uncovered (all 5 not reachable, accepted by D-40; 137:8 and 145:8 pinned by bloxrouteStrategy.test.ts) | The private-relay submit loop: submits each attempt, reconciles inclusion, decides retry, replacement or give-up | **nonce token**. Called only by the three strategies' `sendTransaction`, which run inside the caller's `withNonceLock` (txManager `sendTxWithRetry`) | 27-28 |
| 4 | `deliberateBuyBody` | `src/execution/deliberateBuy.ts:37-656` | 431 | yes | 63/107 branches (59%), 43 uncovered ids; pinned by 27-24: 104/118 branch arms and nested functions, 14 uncovered (the 2 approved, 12 not-reachable candidates back to the operator) | The operator's one-shot deliberate buy: private leg, then public leg; signs (census SIG-013 and the private leg) | **fence**, plus **nonce token** for helpers inside its two `withNonceLock` bodies (private leg :173, public leg :499). No sell lock. Fence only for the late-inclusion handlers it hands to `startInclusionRecheck` (:274, :643), which run after the lock is released | 27-32 |
| 5 | `migrateSchemaSteps` | `src/infra/db/dbSchema.ts:33-728` | 417 | no | not measured (non-money) | Database schema upgrade steps; touches no wallet, no transaction and no trading decision | none (ordinary behavior-neutral break-up; pinned by its migration tests) | 27-25 |
| 6 | `executePartialSell` | `src/exit/partialSell.ts:55-559` | 411 | yes | 82/136 branches (60%), 50 uncovered ids; pinned by 27-24: 130/154 branch arms and nested functions, 23 uncovered (the 1 approved, 22 not-reachable candidates back to the operator) | Sells one or more take-profit tiers; takes and releases the token's sell lock itself (:71, :548) and signs inside three `withNonceLock` bodies (:282, :302, :367) | **both**: sell-lock token for helpers between :71 and :548; nonce token too for helpers inside the three `withNonceLock` bodies. Fence only for `onPartialFinality` (:104), which runs at the confirmation depth after both locks are gone. The token is not captured yet (its `if (!tryAcquireSellLock(...))` is unchanged); 27-30 captures it with the first helper that needs it | 27-30 |
| 7 | `FlashbotsMevStrategy.sendTransaction` | `src/submission/mev/flashbots.ts:75-615` | 311 | yes | 87/117 branches (74%), 26 uncovered ids; pinned by 27-24: 124/129 branch arms and nested functions, 5 uncovered (the 1 approved, 4 not-reachable candidates back to the operator) | The Flashbots strategy: builds, signs and submits bundles for a buy or a sell | **nonce token** (called inside the caller's `withNonceLock`, txManager.ts:132) | 27-28 |
| 8 | `snipeNewV3Pool` | `src/execution/snipeV3.ts:79-508` | 281 | yes | 33/45 branches (73%), 12 uncovered ids; pinned by 27-24: 46/47 branch arms and nested functions, 1 uncovered (none approved, 1 not-reachable candidate back to the operator) | Decides and makes a V3 snipe buy (risk, honeypot and affordability checks, then `submitBuyTx`) | **fence only**: no part of its body runs under a lock; the nonce lock is taken inside `submitBuyTx`, which it calls | 27-32 |
| 9 | `executePublicFallbackSell` | `src/exit/publicFallbackV2.ts:35-334` | 250 | yes | 22/32 branches (69%), 16 uncovered ids; pinned by 27-24: 43/47 branch arms and nested functions, 4 uncovered (the 1 approved, 3 not-reachable candidates back to the operator) | The V2 public-mempool fallback sell (approval and swap signed in its own two `withNonceLock` bodies, :114 and :220) | **both**: sell-lock token (its only caller, `fullSellLocked`, holds the sell lock and calls it outside any nonce lock); nonce token too for helpers inside its two `withNonceLock` bodies | 27-30 |
| 10 | `snipeNewPair` | `src/execution/snipeV2.ts:57-472` | 243 | yes | 32/38 branches (84%), 6 uncovered ids; pinned by 27-24: 39/40 branch arms and nested functions, 1 uncovered (none approved, 1 not-reachable candidate back to the operator) | Decides and makes a V2 snipe buy (as #8) | **fence only** (as #8) | 27-32 |
| 11 | `executePublicFallbackSellV3` | `src/exit/publicFallbackV3.ts:33-271` | 224 | yes | 12/31 branches (39%), 21 uncovered ids; pinned by 27-24: 44/46 branch arms and nested functions, 2 uncovered (the 1 approved, 1 not-reachable candidate back to the operator) | The V3 public fallback sell (its `withNonceLock` bodies at :103 and :195) | **both** (as #9) | 27-30 |
| 12 | `PassthroughMevStrategy.sendTransaction` | `src/submission/mev/passthrough.ts:74-394` | 216 | yes | 71/89 branches (80%), 15 uncovered ids; pinned by 27-24: 93/96 branch arms and nested functions, 3 uncovered (the 2 approved, 1 not-reachable candidate back to the operator) | The public (passthrough) strategy: signs and sends, settles | **nonce token** (as #7) | 27-28 |
| 13 | `BloxrouteMevStrategy.sendTransaction` | `src/submission/mev/bloxroute.ts:94-402` | 190 | yes | 40/61 branches (66%), 18 uncovered ids; pinned by 27-24: 66/69 branch arms and nested functions, 3 uncovered (the 1 approved, 2 not-reachable candidates back to the operator) | The bloXroute strategy: signs and submits through the relay | **nonce token** (as #7) | 27-28 |
| 14 | `signAndSubmit` | `src/submission/mev/flashbots.ts:271-599` | 184 | yes | 47/70 branches (67%), 19 uncovered ids; pinned by 27-24: 72/75 branch arms and nested functions, 3 uncovered (3 not-reachable candidates back to the operator) | Arrow nested in #7: signs and submits one Flashbots attempt | **nonce token** (runs inside #7) | 27-28 |
| 15 | `chainRoutes` | `src/api/routes/chains.ts:44-275` | 179 | no | not measured (non-money) | Dashboard chain list and Stop/Start: flips the chain's stopped mark and pauses or restarts its DEX listeners. It signs, submits, settles and decides no buy or sell; every buy entry point re-reads the stopped mark itself (inside the nonce lock before signing) | none | 27-25 |
| 16 | `decideIntent` | `src/execution/intents.ts:35-220` | 177 | yes | 44/56 branches (79%), 12 uncovered ids; pinned by 27-24: 55/60 branch arms and nested functions, 5 uncovered (the 1 approved, 4 not-reachable candidates back to the operator) | Resolves an unresolved buy intent against the chain (landed, not landed, still open) and records or arms the position: settles a buy | **fence only** (boot pass and per-block re-check; no lock) | 27-32 |
| 17 | `buildChainRegistry` | `src/chain/registry.ts:82-355` | 173 | no | not measured (non-money) | Builds the chain and DEX table from settings | none | 27-25 |
| 18 | `bootFromResume` | `src/app/boot.ts:31-270` | 160 | no | not measured (non-money) | The boot order: calls the reconciliations, the resumes, the listeners and the deliberate buy in turn. It makes no money decision itself; the functions it calls do. Pinned by the boot-order invariant test (AC-47) | none | 27-25 |
| 19 | `controlRoutes` | `src/api/routes/controls.ts:89-319` | 159 | **gray** | 18/32 branches (56%), 14 uncovered ids; pinned by 27-24: 37/42 branch arms and nested functions, 5 uncovered (the 4 approved, 1 not-reachable candidate back to the operator) | Dashboard force-sell and Emergency Sell All: picks the position and calls `executeFullSell` (operator-commanded sells), plus job status and pause/resume | **fence only** (no lock; `executeFullSell` takes the sell lock) | 27-26 |
| 20 | `pollExitStrategy` | `src/exit/pollStrategy.ts:189-405` | 158 | yes | 51/57 branches (89%), 6 uncovered ids; pinned by 27-24: 54/58 branch arms and nested functions, 4 uncovered (none approved, 4 not-reachable candidates back to the operator) | The exit poll: prices the position and decides take-profit, stop-loss, trailing or timed exits | **fence only** (runs on the poll; the sells it starts take their own locks) | 27-31 |
| 21 | `createHttpPoller` | `src/detection/httpPolling.ts:103-272` | 157 | no | not measured (non-money) | Detection: polls the DEX factory logs and hands new pairs to the pair handlers. The buy decision is in the snipe functions (#8, #10) | none | 27-25 |
| 22 | `signAndSettle` | `src/submission/mev/passthrough.ts:160-377` | 155 | yes | 45/56 branches (80%), 9 uncovered ids; pinned by 27-24: 57/59 branch arms and nested functions, 2 uncovered (the 1 approved, 1 not-reachable candidate back to the operator) | Arrow nested in #12: signs, sends and settles one public attempt | **nonce token** (runs inside #12) | 27-28 |
| 23 | `scheduleConfirmBlocksGate` | `src/anti-rug/signals/confirmGate.ts:40-200` | 146 | **gray** | 26/37 branches (70%), 11 uncovered ids; pinned by 27-24: 37/41 branch arms and nested functions, 4 uncovered (the 2 approved, 2 not-reachable candidates back to the operator) | The anti-rug confirmation gate: waits the confirm blocks, re-reads the pool, then dispatches or drops the anti-rug sell | **fence only** (no lock) | 27-26 |
| 24 | `BloxrouteMevStrategy.settleOpenNonce` | `src/submission/mev/bloxroute.ts:423-567` | 143 | yes | 22/38 branches (58%), 15 uncovered ids; pinned by 27-24: 42/48 branch arms and nested functions, 6 uncovered (the 4 approved, 2 not-reachable candidates back to the operator) | After a bloXroute failure, settles the wallet's open nonce (waits for or replaces the relayed transaction) | **nonce token** (runs inside #13) | 27-28 |
| 25 | `decideExitAttempt` | `src/exit/attempts.ts:90-250` | 137 | yes | 61/71 branches (86%), 10 uncovered ids; pinned by 27-24: 80/83 branch arms and nested functions, 3 uncovered (the 1 approved, 2 not-reachable candidates back to the operator) | Resolves a recorded exit attempt against the chain (landed, reorged out, never landed) | **fence only**. Correction to RESEARCH (it assumed the sell lock): it runs from the boot pass (`reconcileExitAttempts`) and the per-block re-check (`watchExitAttempt`), never under the sell lock or the nonce lock | 27-31 |
| 26 | `delegatesOnlyToImplementationSlot` | `src/safety/honeypot/proxyProof.ts:167-303` | 134 | **gray** | 86/149 branches (58%), 59 uncovered ids; pinned by 27-24: 151/153 branch arms and nested functions, 2 uncovered (none approved, 2 not-reachable candidates back to the operator) | Pure bytecode proof inside the honeypot scan: a false answer refuses the buy of an EIP-1967 proxy token, a true answer lets it through | **fence only** (pure function, no I/O, no lock) | 27-26 |
| 27 | `recordAttemptFromChain` | `src/exit/attemptRecord.ts:61-199` | 133 | yes | 45/50 branches (90%), 5 uncovered ids; pinned by 27-24: 53/53 branch arms and nested functions, none uncovered | Records a landed exit sell from its receipt and closes or keeps the position: settles a sell | **fence only** (called only by #25; correction to RESEARCH as for #25) | 27-31 |
| 28 | `dispatchAntiRugExit` | `src/anti-rug/exitTrigger.ts:205-394` | 124 | **gray** | 20/29 branches (69%), 11 uncovered ids; pinned by 27-24: 32/33 branch arms and nested functions, 1 uncovered (the 1 approved) | Dispatches the anti-rug exit (dry-run, breaker, then `executeFullSell` with reason anti-rug) and reports the outcome | **fence only** (no lock; `executeFullSell` takes the sell lock) | 27-26 |
| 29 | `tradeRoutes` | `src/api/routes/trades.ts:44-198` | 121 | no | not measured (non-money) | Dashboard trade list and trade detail (two GET routes); read-only | none | 27-25 |
| - | `ChainWsOwner` (class; not a function) | `src/infra/providers/wsOwner.ts` | 703 (file) | no | not measured (non-money) | The per-chain WebSocket owner; a file over 400 with no function over 120. Listed as the one non-function blocker | none | 27-26 |

## Gray-zone functions (recommended answer first)

| Function | What it does with money | Recommendation | Why | Cost if money-path |
|---|---|---|---|---|
| `controlRoutes` | The dashboard's Force Sell and Emergency Sell All: it picks the position and calls `executeFullSell` | **money-path** | It decides an operator-commanded sell. It also serves non-money routes (job status, pause), and a function on both counts as money-path (AC-15) | 10 gap ids (4 not reachable) |
| `dispatchAntiRugExit` | Decides whether the anti-rug sell runs (dry-run mode, the circuit breaker) and starts it | **money-path** | It decides a sell | 10 gap ids (1 not reachable) |
| `scheduleConfirmBlocksGate` | Waits the confirmation blocks after an anti-rug signal, re-reads the pool, then fires or drops the anti-rug sell | **money-path** | It decides a sell | 9 gap ids (2 not reachable) |
| `delegatesOnlyToImplementationSlot` | Pure bytecode check inside the honeypot scan. "true" lets the buy of a proxy token through; "false" refuses it | **money-path** | Its answer decides a buy: a wrong "true" would let a disguised honeypot be bought. It has no lock, no await and no I/O, so its break-up risk is only a changed answer, which is what the AC-16 pins catch | 59 gap ids, the most of any function. All are reachable: the harness serves any contract code a test gives it, so each case is one crafted bytecode |

If the operator rules a gray function not money-path, its `AC16` line is deleted and it is broken up in 27-26 as an ordinary behavior-neutral refactor (its own tests only).

## Differences from the RESEARCH and SPEC lists

- **Same 29 functions.** Paths are the post-move domain paths; a few counts moved a little with the earlier moves and the token commit (`fullSellLocked` 722 to 717, `FlashbotsMevStrategy.sendTransaction` 323 to 311, `executePartialSell` 417 to 411, `PassthroughMevStrategy.sendTransaction` 222 to 216, `BloxrouteMevStrategy.sendTransaction` 193 to 190, `buildChainRegistry` 179 to 173, `bootFromResume` 161 to 160, `controlRoutes` 157 to 159, `pollExitStrategy` 157 to 158).
- **`decideExitAttempt` and `recordAttemptFromChain`: fence only, not the sell-lock token.** RESEARCH assumed they run inside the sell run. Reading shows they run from the boot pass (`reconcileExitAttempts`) and the per-block re-check (`watchExitAttempt`), never under the sell lock or the nonce lock.
- **`snipeNewPair` and `snipeNewV3Pool`: fence only.** RESEARCH gave the nonce token to "helpers inside the buy's lock", but no part of their bodies runs under a lock: the nonce lock is taken inside `submitBuyTx`, which they call.
- **`executePublicFallbackSell` and `executePublicFallbackSellV3`: both tokens, as assumed**, confirmed by reading: their only caller (`fullSellLocked`) holds the sell lock and calls them outside any nonce lock, and they take the nonce lock themselves.
- Every other lock answer matches RESEARCH's assumption, now verified. The SPEC has no list of its own; AC-15's definition is applied as written.

## Lock rules for the break-ups (27-27 to 27-32)

- A helper that runs under the sell lock takes the `SellLockHeld` token; under the nonce lock, the `NonceLockHeld` token; under both, both.
- **A closure that runs after the lock is released never takes a token.** Finality handlers and late-inclusion re-checks run at the confirmation depth, after both locks are gone: `onSellFinality` (fullSell.ts:418), `onPartialFinality` (partialSell.ts:104), and the handlers `deliberateBuyBody` passes to `startInclusionRecheck` (deliberateBuy.ts:274, :643). Giving them a token would be the "token stored and used after its lock" pattern review rejects (D-03). Their helpers are fence only.
- `executePartialSell` does not capture its token yet (its `if (!tryAcquireSellLock(...))` is unchanged); 27-30 captures it together with its first helper that needs it.
- A token is never made with a cast (`as NonceLockHeld`, `as SellLockHeld`) outside the two lock modules; review checks every break-up for it (T-27-49).

## How the coverage was measured

- One run, at `2404abd2`, on 2026-12-17: `node node_modules/vitest/vitest.mjs run --project realpath --coverage --coverage.reporter=json --coverage.reportsDirectory=<scratch>/27-23-cov --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 --coverage.thresholds.branches=0 --coverage.thresholds.statements=0`. Result: 303 files, 1,069 tests passed, 470 s; recordings compared, none written.
- **Uncovered id** (the derivation 27-24's AC-16 check uses): `<line>:<column>` of the start of an uncovered branch arm (`branchMap[id].locations[i].start`, or `branchMap[id].loc.start` when the arm has no location of its own, as for the implicit `else` of an `if`) or of a nested function that never ran (`fnMap[id].loc.start`), counted only when that line lies inside the function's line span. Two arms with the same start (an `if` whose true arm and implicit `else` both never ran) are one id.
- A nested function counts inside its parent too (AC-13): `signAndSubmit`'s ids are also `FlashbotsMevStrategy.sendTransaction`'s, and `signAndSettle`'s are also `PassthroughMevStrategy.sendTransaction`'s. That is why the per-function counts add up to 519 while the distinct points are 491.
- **Reachable by default.** The harness answers every RPC call, relay call and contract read a test chooses, injects send and read faults, reorgs blocks, lags receipts, locks database writes, refuses alerts, restarts the bot and steps a fixed clock. So a branch is listed as not reachable only when the code itself, its types or its callers rule it out, with the reason. If 27-24, writing a gap test, finds a branch listed reachable that no test can reach, it comes back to the operator to add it to the unreachable list (one short round); it is never dropped silently.

## Not reachable by the harness: the six kinds

- **U1, a thrown value that is not an Error (14 ids).** The `: String(err)` side of `err instanceof Error ? err.message : String(err)`. Everything thrown on these paths is an Error object: `src/` throws only Errors, and ethers, better-sqlite3, Node and the harness's faults (which reach the code through ethers) reject only with Errors.
- **U2, a default the types rule out (7 ids).** `ctx.chain.confirmDepth ?? 3` and `ctx.chain.blockTimeMs ?? 12_000` (both are required numbers the chain registry always sets), and `applyGasMultiplier(baseFeeWei, …) ?? 0n` (it returns null only for a null fee, and the base fee is always a bigint).
- **U3, a wallet with no provider (3 ids, 4 rows).** Every chain's wallet is built connected to its HTTP provider (`new ethers.Wallet(key, httpProvider)`, src/chain/context.ts).
- **U4, a state ruled out earlier in the same code (5 ids).** Named one by one in the tables: the routine-sell floor guard in `fullSellLocked`, and the "no nonce lock held" checks in `settleUnderLock` and `settleOpenNonce`, which run only inside the lock.
- **U5, a settle with no logger (1 id).** All five callers of `settleUnderLock` pass one.
- **U6, a router answer that is not an array (1 id).** ethers decodes `getAmountsOut` into a Result, which is an Array, or throws first.

## AC16 lines (27-24's AC-16 check compares against these)

One line per money-path and gray function: the function as check-sizes names it, its file, its line span, and the approved not-reachable ids. 27-24 appends ` pins=<test files>`.

```
AC16 fullSellLocked src/exit/fullSell.ts 318-1353 unreachable=412:8,457:47,496:8,539:143,585:12,794:72,867:81,887:43,887:66,1111:20,1120:200,1129:50,1174:65,1175:70,1286:121,1302:56 pins=test/realpath/characterization/fullSellLocked.test.ts,test/realpath/triage/AUD-API-022.test.ts,test/realpath/triage/AUD-API-032.test.ts,test/realpath/triage/AUD-TX-051.test.ts,test/realpath/triage/AUD-EXIT-042.test.ts
AC16 settleUnderLock src/submission/txSettle.ts 147-873 unreachable=154:45,165:17,173:33,370:8,392:8,396:246,477:8,509:129,770:89,785:24,793:24 pins=test/realpath/characterization/settleUnderLock.test.ts,test/realpath/txSettle.test.ts,test/realpath/triage/AUD-TX-041.test.ts,test/realpath/triage/AUD-TX-047.test.ts,test/realpath/triage/AUD-TX-048.test.ts,test/realpath/triage/AUD-TX-054.test.ts,test/realpath/triage/AUD-TX-049.test.ts
AC16 submitWithReconciliation src/submission/mev/reconciliation.ts 106-737 unreachable=123:44,123:56,271:12,492:60,627:12 pins=test/realpath/characterization/submitWithReconciliation.test.ts,test/realpath/triage/AUD-TX-010.test.ts,test/realpath/triage/AUD-TX-016.test.ts,test/realpath/triage/AUD-TX-018.test.ts,test/realpath/triage/AUD-TX-020.test.ts,test/realpath/triage/AUD-TX-050.test.ts,test/realpath/characterization/bloxrouteStrategy.test.ts
AC16 deliberateBuyBody src/execution/deliberateBuy.ts 37-656 unreachable=95:116,114:8,239:13,259:45,272:12,277:46,388:52,408:134,430:62,460:84,461:79,611:15,641:4,646:38 pins=test/realpath/characterization/deliberateBuyBody.test.ts
AC16 executePartialSell src/exit/partialSell.ts 55-559 unreachable=159:50,177:12,184:45,192:8,194:8,217:8,319:15,379:16,383:45,384:44,404:8,413:30,436:21,438:20,447:208,460:22,462:18,465:12,511:8,516:51,536:12,536:39,536:77 pins=test/realpath/characterization/executePartialSell.test.ts
AC16 FlashbotsMevStrategy.sendTransaction src/submission/mev/flashbots.ts 75-615 unreachable=138:85,195:18,450:12,453:73,547:64 pins=test/realpath/characterization/flashbotsStrategy.test.ts
AC16 snipeNewV3Pool src/execution/snipeV3.ts 79-508 unreachable=440:32 pins=test/realpath/characterization/snipeNewV3Pool.test.ts
AC16 executePublicFallbackSell src/exit/publicFallbackV2.ts 35-334 unreachable=44:4,44:31,66:12,289:12 pins=test/realpath/characterization/publicFallbackV2.test.ts
AC16 snipeNewPair src/execution/snipeV2.ts 57-472 unreachable=386:32 pins=test/realpath/characterization/snipeNewPair.test.ts
AC16 executePublicFallbackSellV3 src/exit/publicFallbackV3.ts 33-271 unreachable=59:12,240:12 pins=test/realpath/characterization/publicFallbackV3.test.ts
AC16 PassthroughMevStrategy.sendTransaction src/submission/mev/passthrough.ts 74-394 unreachable=127:85,242:12,345:12 pins=test/realpath/characterization/passthroughStrategy.test.ts
AC16 BloxrouteMevStrategy.sendTransaction src/submission/mev/bloxroute.ts 94-402 unreachable=143:86,174:12,368:20 pins=test/realpath/characterization/bloxrouteStrategy.test.ts
AC16 signAndSubmit src/submission/mev/flashbots.ts 271-599 unreachable=450:12,453:73,547:64 pins=test/realpath/characterization/flashbotsStrategy.test.ts
AC16 decideIntent src/execution/intents.ts 35-220 unreachable=115:47,137:8,143:82,144:78,164:52 pins=test/realpath/characterization/decideIntent.test.ts
AC16 controlRoutes src/api/routes/controls.ts 89-319 unreachable=157:45,167:85,204:98,260:80,280:81 pins=test/realpath/characterization/controlRoutes.test.ts
AC16 pollExitStrategy src/exit/pollStrategy.ts 189-405 unreachable=202:4,204:4,206:42,242:4 pins=test/realpath/characterization/pollExitStrategy.test.ts
AC16 signAndSettle src/submission/mev/passthrough.ts 160-377 unreachable=242:12,345:12 pins=test/realpath/characterization/passthroughStrategy.test.ts
AC16 scheduleConfirmBlocksGate src/anti-rug/signals/confirmGate.ts 40-200 unreachable=82:8,116:70,135:66,172:8 pins=test/realpath/characterization/scheduleConfirmBlocksGate.test.ts,test/realpath/triage/AUD-ANTIRUG-003.test.ts,test/realpath/triage/AUD-ANTIRUG-037.test.ts
AC16 BloxrouteMevStrategy.settleOpenNonce src/submission/mev/bloxroute.ts 423-567 unreachable=435:61,436:8,439:87,473:121,528:16,562:12 pins=test/realpath/characterization/bloxrouteStrategy.test.ts
AC16 decideExitAttempt src/exit/attempts.ts 90-250 unreachable=136:99,150:8,213:56 pins=test/realpath/characterization/decideExitAttempt.test.ts
AC16 delegatesOnlyToImplementationSlot src/safety/honeypot/proxyProof.ts 167-303 unreachable=185:12,276:20 pins=test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts
AC16 recordAttemptFromChain src/exit/attemptRecord.ts 61-199 unreachable=none pins=test/realpath/characterization/recordAttemptFromChain.test.ts
AC16 dispatchAntiRugExit src/anti-rug/exitTrigger.ts 205-394 unreachable=356:58 pins=test/realpath/characterization/dispatchAntiRugExit.test.ts
```

## Uncovered branches, function by function

Each table lists every uncovered id inside the function's span: what the real-path suite never saw at that point, the source line, and the verdict. "reachable: gap" means 27-24 adds a real-path test whose scenario makes that point run; the line above each table names the harness tools that do it.

#### fullSellLocked (`src/exit/fullSell.ts:318-1353`)

Branches 233/290 covered, nested functions 24/24 run; 52 uncovered ids: 46 reachable (27-24 gap tests), 6 not reachable by the harness.

How 27-24 reaches the gaps: the harness's reorg() after a landed sell (relanded, reorged out and still able to land, reorged out for good), a balance read above or below dust at the confirmation depth, the DB write lock on the sell row and on the exit-attempt row, an intent-identity position, a dashboard sell that passes a report, a lock-wait timeout, and a recon outcome of included with no hash.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 337:8 | the condition was never true | `if (report && v === 'closed') report.sold = true;` | reachable: gap |  |
| 412:8 | the condition was never false | `if (ref.kind === 'trade') deleteExitState.run(ref.tradeId);` | reachable: gap |  |
| 424:12 | the condition was never false | `if (heldAtDepth <= (await dustAtSell())) {` | reachable: gap |  |
| 435:8 | the condition was never true | `if (outcome.kind === 'relanded') {` | reachable: gap |  |
| 436:12 | the condition was never true; the condition was never false | `if (sellRowId !== null) updateTradeBlockById.run(outcome.blockNumber, sellRowId);` | reachable: gap |  |
| 444:8 | the condition was never true | `if (held <= (await dustAtSell())) {` | reachable: gap |  |
| 449:12 | the condition was never true; the condition was never false | `if (closePending) {` | reachable: gap |  |
| 457:47 | operand 2 of 2 never evaluated | `const deadlineSec = sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;` | reachable: gap |  |
| 458:101 | the `:` arm never ran | `const state = sellRowId !== null ? await reorgedSellState(ctx, outcome, info, deadlineSec) : 'landed';` | reachable: gap |  |
| 465:16 | the `:` arm never ran | `: '';` | reachable: gap |  |
| 470:12 | the condition was never false | `if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });` | reachable: gap |  |
| 473:8 | the condition was never true | `if (state !== 'can-land' \|\| sellRowId === null) return;` | reachable: gap |  |
| 475:8 | the condition was never true | `if (settled === 'landed') {` | reachable: gap |  |
| 477:12 | the condition was never true; the condition was never false | `if (r) updateTradeBlockById.run(r.blockNumber, sellRowId);` | reachable: gap |  |
| 484:27 | operand 1 of 2 never evaluated | `block: r?.blockNumber ?? null,` | reachable: gap |  |
| 484:45 | operand 2 of 2 never evaluated | `block: r?.blockNumber ?? null,` | reachable: gap |  |
| 496:8 | the condition was never true | `if (!later) return;` | reachable: gap |  |
| 501:8 | the condition was never false | `if (r?.id != null) markExitAttemptReorgedOut(r.id, { hash: info.hash });` | reachable: gap |  |
| 539:143 | the `:` arm never ran | `await nonClosing(position, reason, 'unknown-dex', { detail: '${dex.name}, ${dex.dexType}${dex.dexType === 'v3'` | reachable: gap |  |
| 585:12 | the condition was never true | `if (routineFloor === null) throw new Error('a routine private sell was built with no floor');` | not reachable (U4) | a routine private sell with no floor: a non-anti-rug sell sets `routineFloor` from the quote or returns at :553 (`!f.ok`) before anything is built; an anti-rug or promoted sell returns before this line |
| 656:12 | the condition was never true | `if (!g.ok) {` | reachable: gap |  |
| 735:22 | the condition was never false | `if (reason === 'operator-emergency' && ticket?.promoted !== true) {` | reachable: gap |  |
| 794:72 | operand 2 of 2 never evaluated | `const plannedAt = missed.lastTargetPlannedAt ?? Date.now();` | reachable: gap |  |
| 828:69 | the `?` arm never ran | `const held: bigint = recon?.outcome === 'included' ? -1n : await token.balanceOf(ctx.wallet.address);` | reachable: gap |  |
| 867:81 | operand 2 of 2 never evaluated | `const g: { recon: ReconcileOutcome \| null; held: bigint } = guard ?? { recon: null, held: await token.balance` | reachable: gap |  |
| 886:23 | the condition was never true | `} else if (recon.outcome === 'included') {` | reachable: gap |  |
| 887:29 | operand 1 of 3 never evaluated | `txHash = recon.hash ?? priv.lastSignedHash ?? null;` | reachable: gap |  |
| 887:43 | operand 2 of 3 never evaluated | `txHash = recon.hash ?? priv.lastSignedHash ?? null;` | reachable: gap |  |
| 887:66 | operand 3 of 3 never evaluated | `txHash = recon.hash ?? priv.lastSignedHash ?? null;` | reachable: gap |  |
| 935:16 | the condition was never true | `if (heldNow <= dustNow) {` | reachable: gap |  |
| 949:12 | the condition was never false | `if (txHash === null) {` | reachable: gap |  |
| 1108:85 | operand 2 of 2 never evaluated | `if (txHash) intentSell.rowId = recordLandedExitSell(landedRec?.id ?? null, sellRow).rowId;` | reachable: gap |  |
| 1109:21 | the condition was never false | `else {` | reachable: gap |  |
| 1111:20 | the condition was never true; the condition was never false | `if (ins?.lastInsertRowid !== undefined) intentSell.rowId = Number(ins.lastInsertRowid);` | reachable: gap |  |
| 1120:200 | the `:` arm never ran | `'*[EXIT]* \'${tokenAddress}\' (${positionLabel(ref)}): the sell ${String(txHash)} landed, but its trades row c` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 1129:50 | the `?` arm never ran | `sellRowId = sellRowid === undefined ? null : Number(sellRowid);` | reachable: gap |  |
| 1154:20 | the condition was never true | `if (priv.lastSignedHash === txHash && priv.lastNonce != null) nonce = priv.lastNonce;` | reachable: gap |  |
| 1154:58 | operand 2 of 2 never evaluated | `if (priv.lastSignedHash === txHash && priv.lastNonce != null) nonce = priv.lastNonce;` | reachable: gap |  |
| 1165:20 | the condition was never false | `if (nonce != null) {` | reachable: gap |  |
| 1174:65 | operand 2 of 2 never evaluated | `depth: ctx.chain.confirmDepth ?? 3,` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 1175:70 | operand 2 of 2 never evaluated | `blockTimeMs: ctx.chain.blockTimeMs ?? 12_000,` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 1183:16 | the condition was never true | `if (!watched) {` | reachable: gap |  |
| 1206:8 | the condition was never false | `if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);` | reachable: gap |  |
| 1210:39 | the `?` arm never ran | `'${reason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : '*${reason}'} sell left tokens:* \'${tokenAddress}\': a sell l` | reachable: gap |  |
| 1265:12 | the condition was never false | `if (report) report.reason = e.why;` | reachable: gap |  |
| 1268:100 | operand 2 of 2 never evaluated | `if (lockWaitEnded(e) && report) report.heldBy = (e as { heldBy?: string \| null }).heldBy ?? null;` | reachable: gap |  |
| 1286:121 | the `:` arm never ran | `await nonClosing(position, reason, 'lock-wait-ended', { detail: '${code}: ${e instanceof Error ? e.message : S` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 1302:56 | the `:` arm never ran | `const errMsg = e instanceof Error ? e.message : String(e);` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 1319:8 | the condition was never true | `if (heldBalance >= 0n && heldBalance <= dust) {` | reachable: gap |  |
| 1331:104 | the `:` arm never ran | `reason === 'anti-rug' ? '*[ANTI-RUG EXIT]* sell reported failure but position closed' : '*${reason}* sell repo` | reachable: gap |  |
| 1331:40 | the `?` arm never ran | `reason === 'anti-rug' ? '*[ANTI-RUG EXIT]* sell reported failure but position closed' : '*${reason}* sell repo` | reachable: gap |  |
| 1333:12 | the condition was never true; the condition was never false | `if (report) Object.assign(report, { sold: true, reason: 'the sell reported failure but the balance shows the p` | reachable: gap |  |

#### settleUnderLock (`src/submission/txSettle.ts:147-873`)

Branches 216/268 covered, nested functions 41/47 run; 53 uncovered ids: 50 reachable (27-24 gap tests), 3 not reachable by the harness.

How 27-24 reaches the gaps: a takeover lend (an anti-rug op queued while a buy or sell settles), a legacy-fee answer and a below-bump replacement, a replacement the node refuses, an alert the channel refuses, the DB write lock on the takeover row, and a withdrawn signed hash.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 154:45 | operand 2 of 2 never evaluated | `const sink: ReconcileLogger = ctx.log ?? log;` | not reachable (U5) | a settle with no logger: all five callers of settleUnderLock pass one (four a ChainContext, the two strategies their `log`) |
| 165:17 | the condition was never false | `else await sendChainAlert('[${ctx.chain.name.toUpperCase()}]', msg);` | reachable: gap |  |
| 166:37 | the nested function `(anonymous_12)` never ran | `})().catch((err: unknown) => {` | reachable: gap |  |
| 173:33 | operand 2 of 2 never evaluated | `const ownerOp = scope?.op ?? 'unlocked';` | not reachable (U4) | a settle outside the nonce lock: every caller holds the wallet lock (all census rows locked), and while lent the scope reads inactive but is not null |
| 225:179 | the `:` arm never ran | `'*[WALLET RECOVERED]* ${ctx.chain.name}: nonce ${nonce} of wallet \'${wallet}\' settled (${outcome.kind}${'has` | reachable: gap |  |
| 284:8 | the condition was never true | `if (takeoverHashes.some((t) => t.lastTargetBlock === undefined)) return true;` | reachable: gap |  |
| 286:8 | the condition was never true | `if (head === undefined) return true;` | reachable: gap |  |
| 298:8 | the condition was never true | `if (tx === null) return false;` | reachable: gap |  |
| 315:114 | the `:` arm never ran | `'*[TX TAKEN OVER BY ANTI-RUG]* ${ctx.chain.name}: the ${what}${opts.token ? ' of \'${opts.token}\'' : ''} at n` | reachable: gap |  |
| 317:71 | the `:` arm never ran | `(executed ? ': the ${what} took effect under that hash.' : ' and REVERTED (status 0): gas paid, nothing execut` | reachable: gap |  |
| 333:95 | the `:` arm never ran | `return finish(executed ? { kind: 'mined', hash: t.hash, receipt: r, replaced: true } : { kind: 'reverted', has` | reachable: gap |  |
| 359:16 | the condition was never true | `if (!sameAddr(tx.from, wallet) \|\| tx.nonce !== nonce) continue;` | reachable: gap |  |
| 370:8 | the condition was never true | `if (scope === null \|\| !scope.isActive()) {` | reachable: gap |  |
| 377:8 | the condition was never true | `if (eligibleWaiter() !== undefined) return false;` | reachable: gap |  |
| 392:8 | the condition was never false | `if (!known) {` | reachable: gap |  |
| 396:246 | the `:` arm never ran | `const msg = '*[TX NOT REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${hashes[hashes.length - 1]` | reachable: gap |  |
| 477:8 | the condition was never true | `if (c === undefined) return undefined;` | reachable: gap |  |
| 485:8 | the condition was never true | `if (bidNow === undefined) return undefined;` | reachable: gap |  |
| 488:19 | the `?` arm never ran | `? ({` | reachable: gap |  |
| 490:54 | the `?` arm never ran | `field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',` | reachable: gap |  |
| 490:67 | the `:` arm never ran | `field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',` | reachable: gap |  |
| 500:99 | the nested function `(anonymous_35)` never ran | `const takeoverRecordFailed = (takerOp: string, hash: string, n: number, err: unknown): void => {` | reachable: gap |  |
| 505:8 | the condition was never true; the condition was never false | `if (takeoverRecordAlerted) return;` | reachable: gap |  |
| 508:110 | the `:` arm never ran | `'*[TAKEOVER NOT RECORDED]* ${ctx.chain.name}: the ${what}${opts.token ? ' of \'${opts.token}\'' : ''} at nonce` | reachable: gap |  |
| 508:84 | the `?` arm never ran | `'*[TAKEOVER NOT RECORDED]* ${ctx.chain.name}: the ${what}${opts.token ? ' of \'${opts.token}\'' : ''} at nonce` | reachable: gap |  |
| 509:115 | the `?` arm never ran | `'the anti-rug transaction ${hash} (${takerOp}) that takes its nonce over (${err instanceof Error ? err.message` | reachable: gap |  |
| 509:129 | the `:` arm never ran | `'the anti-rug transaction ${hash} (${takerOp}) that takes its nonce over (${err instanceof Error ? err.message` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 548:46 | the nested function `(anonymous_40)` never ran | `withdrawSigned: (hash: string) => {` | reachable: gap |  |
| 549:58 | the nested function `(anonymous_41)` never ran | `const i = takeoverHashes.findIndex((t) => t.hash.toLowerCase() === hash.toLowerCase());` | reachable: gap |  |
| 550:16 | the condition was never true; the condition was never false | `if (i < 0) return;` | reachable: gap |  |
| 577:94 | the `?` arm never ran | `'*[ANTI-RUG BLOCKED BY STUCK NONCE]* ${ctx.chain.name}: the ${what}${opts.token ? ' of \'${opts.token}\'' : ''` | reachable: gap |  |
| 679:61 | the nested function `(anonymous_50)` never ran | `const taken = takeoverHashes.find((t) => t.hash.toLowerCase() === found.hash.toLowerCase());` | reachable: gap |  |
| 680:20 | the condition was never true | `if (r && taken) {` | reachable: gap |  |
| 682:24 | the condition was never true; the condition was never false | `if (o !== undefined) return o;` | reachable: gap |  |
| 684:20 | the condition was never true | `if (r && prior.some((h) => h.toLowerCase() === found.hash.toLowerCase()))` | reachable: gap |  |
| 684:47 | the nested function `(anonymous_51)` never ran | `if (r && prior.some((h) => h.toLowerCase() === found.hash.toLowerCase()))` | reachable: gap |  |
| 695:34 | the `:` arm never ran | `: { kind: 'reverted', hash: found.hash, receipt: r },` | reachable: gap |  |
| 698:20 | the condition was never false | `if (r) {` | reachable: gap |  |
| 743:20 | the condition was never false | `if (takerOp !== undefined && scope !== null) {` | reachable: gap |  |
| 761:24 | the condition was never true | `if (result.status === 'taken' && !takeoverHashes.some((x) => x.hash.toLowerCase() === result.hash.toLowerCase(` | reachable: gap |  |
| 769:23 | the condition was never false; the condition was never true | `} else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - waitStart >= boundMs) {` | reachable: gap |  |
| 769:27 | operand 1 of 3 never evaluated | `} else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - waitStart >= boundMs) {` | reachable: gap |  |
| 769:46 | operand 2 of 3 never evaluated | `} else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - waitStart >= boundMs) {` | reachable: gap |  |
| 769:75 | operand 3 of 3 never evaluated | `} else if (t !== undefined && t.r.kind === 'below-bump' && Date.now() - waitStart >= boundMs) {` | reachable: gap |  |
| 770:124 | the `:` arm never ran | `await takeoverBlockedNow(t.r, t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob` | reachable: gap |  |
| 770:89 | the `?` arm never ran | `await takeoverBlockedNow(t.r, t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob` | reachable: gap |  |
| 785:24 | the condition was never false | `if (upgradeWait === u) upgradeWait = null;` | reachable: gap |  |
| 793:24 | the condition was never false | `if (yieldWait === w) yieldWait = null;` | reachable: gap |  |
| 825:8 | the condition was never true | `if (bidNow === undefined) return;` | reachable: gap |  |
| 830:54 | the `?` arm never ran | `field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',` | reachable: gap |  |
| 840:109 | the `:` arm never ran | `const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL` | reachable: gap |  |
| 840:59 | the `?` arm never ran | `const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL` | reachable: gap |  |
| 840:75 | the `?` arm never ran | `const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL` | reachable: gap |  |

#### submitWithReconciliation (`src/submission/mev/reconciliation.ts:106-737`)

Branches 147/184 covered, nested functions 9/10 run; 36 uncovered ids: 36 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: relay acceptances that never mine across attempts, the nonce consumed by another transaction between attempts, a routine sell asked to yield to a queued anti-rug waiter, a lost race, a reverted inclusion, and a bid stopped at the ceiling or by affordability.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 123:44 | the default value was never used | `alert: (msg: string) => Promise<void> = async () => {},` | reachable: gap |  |
| 123:56 | the nested function `(anonymous_1)` never ran | `alert: (msg: string) => Promise<void> = async () => {},` | reachable: gap |  |
| 137:8 | the condition was never false | `if (broadcast) broadcast.missed = { cause, attempts };` | reachable: gap |  |
| 145:8 | the condition was never true | `if (!broadcast?.finality) return;` | reachable: gap |  |
| 182:8 | the condition was never true | `if (end !== 'passed') {` | reachable: gap |  |
| 190:8 | the condition was never true | `if (last.outcome !== 'not-landed') return last;` | reachable: gap |  |
| 259:8 | the condition was never true | `if (last.outcome !== 'not-landed') return last;` | reachable: gap |  |
| 265:8 | the condition was never true | `if (sellScope === null \|\| sellScope.lane !== 'routine' \|\| !sellScope.yieldRequested()) return null;` | reachable: gap |  |
| 266:8 | the condition was never true | `if (!more) {` | reachable: gap |  |
| 271:12 | the condition was never true; the condition was never false | `if (broadcast && broadcast.signedTxHash === hash) {` | reachable: gap |  |
| 271:16 | operand 1 of 2 never evaluated | `if (broadcast && broadcast.signedTxHash === hash) {` | reachable: gap |  |
| 271:29 | operand 2 of 2 never evaluated | `if (broadcast && broadcast.signedTxHash === hash) {` | reachable: gap |  |
| 297:8 | the condition was never false | `if (latest > submittedNonce) {` | reachable: gap |  |
| 299:12 | the condition was never true | `if (again.outcome === 'included' \|\| again.outcome === 'reverted') return { decided: again };` | reachable: gap |  |
| 324:8 | the condition was never true | `if (prevSubmittedNonce !== null && prevSignedTxHash !== null && nonce > prevSubmittedNonce) {` | reachable: gap |  |
| 336:44 | the `?` arm never ran | `prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {},` | reachable: gap |  |
| 336:81 | the `:` arm never ran | `prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {},` | reachable: gap |  |
| 338:12 | the condition was never true | `if (outcome.outcome === 'lost-race') {` | reachable: gap |  |
| 357:19 | the condition was never false | `} else {` | reachable: gap |  |
| 368:12 | the condition was never true | `if (decided !== null) {` | reachable: gap |  |
| 374:12 | the condition was never true | `if (atBoundary === 'stepped-aside') {` | reachable: gap |  |
| 378:16 | the condition was never true; the condition was never false | `if ('decided' in again) {` | reachable: gap |  |
| 386:19 | the condition was never true | `} else if (atBoundary !== null && atBoundary !== 'decided-not-landed') {` | reachable: gap |  |
| 386:46 | operand 2 of 2 never evaluated | `} else if (atBoundary !== null && atBoundary !== 'decided-not-landed') {` | reachable: gap |  |
| 492:60 | operand 2 of 2 never evaluated | `const sendAlert = broadcast?.finality?.alert ?? alert;` | reachable: gap |  |
| 549:12 | the condition was never false | `if (nativeReceipt && nativeReceipt.status === 1) {` | reachable: gap |  |
| 580:26 | operand 1 of 2 never evaluated | `outcome = decided ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, c` | reachable: gap |  |
| 580:38 | operand 2 of 2 never evaluated | `outcome = decided ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, c` | reachable: gap |  |
| 591:20 | the condition was never true | `if ('decided' in again) {` | reachable: gap |  |
| 598:23 | the condition was never true | `} else if (atBoundary === 'decided-not-landed') {` | reachable: gap |  |
| 627:12 | the condition was never true | `if (lostRaceResigned) {` | reachable: gap |  |
| 651:8 | the condition was never true | `if (outcome.outcome === 'reverted') {` | reachable: gap |  |
| 668:85 | the `:` arm never ran | `const ceilingKnob = feeLeg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI';` | reachable: gap |  |
| 671:18 | the `?` arm never ran | `? 'MEV bundle not included after ${attempt + 1} attempt(s); the bid is at what the wallet can afford (a ${aff.` | reachable: gap |  |
| 679:45 | the `?` arm never ran | `boundBy: boundByWallet ? 'affordability' : ceilingKnob,` | reachable: gap |  |
| 683:44 | the `?` arm never ran | `await missedEnd(boundByWallet ? 'affordability' : 'ceiling', attempt + 1, msg);` | reachable: gap |  |

#### deliberateBuyBody (`src/execution/deliberateBuy.ts:37-656`)

Branches 63/107 covered, nested functions 10/11 run; 43 uncovered ids: 41 reachable (27-24 gap tests), 2 not reachable by the harness.

How 27-24 reaches the gaps: an unaffordable entry, a FloorRefused quote, a private leg that is included, lands not-ours or reverts, a short getAmountsOut answer, a gas price above the buy maximum, and a public leg that reverts, has its nonce consumed or is not mined.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 57:4 | the condition was never true | `if (!(await enforceEntryExitAffordability(ctx, targetToken, 'deliberate', amountInWei))) {` | reachable: gap |  |
| 95:116 | the `:` arm never ran | `const reason = err instanceof FloorRefused ? err.code : sanitizeReason(err instanceof Error ? err.message : St` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 95:53 | the `?` arm never ran | `const reason = err instanceof FloorRefused ? err.code : sanitizeReason(err instanceof Error ? err.message : St` | reachable: gap |  |
| 114:8 | the condition was never true | `if (id === null) throw new Error('executeDeliberateBuy: a transaction was signed before the intent row existed` | reachable: gap |  |
| 119:20 | the `?` arm never ran | `? { hash: a.hash, nonce: a.nonce, cancel: true as const }` | reachable: gap |  |
| 227:8 | the condition was never false | `if (!isBuyPreempted(e)) throw e;` | reachable: gap |  |
| 239:13 | the condition was never false | `else privWatch.unbind();` | reachable: gap |  |
| 253:4 | the condition was never false | `if (priv.lastSignedHash && priv.lastNonce != null) {` | reachable: gap |  |
| 256:8 | the condition was never true | `if (recon.outcome === 'included') {` | reachable: gap |  |
| 259:31 | operand 1 of 2 never evaluated | `const landedHash = recon.hash ?? priv.lastSignedHash;` | reachable: gap |  |
| 259:45 | operand 2 of 2 never evaluated | `const landedHash = recon.hash ?? priv.lastSignedHash;` | reachable: gap |  |
| 272:12 | the condition was never true; the condition was never false | `if (lateTradeId !== null) {` | reachable: gap |  |
| 277:29 | operand 1 of 2 never evaluated | `receipt: recon.receipt ?? null,` | reachable: gap |  |
| 277:46 | operand 2 of 2 never evaluated | `receipt: recon.receipt ?? null,` | reachable: gap |  |
| 288:8 | the condition was never true | `if (recon.outcome === 'landed-not-ours' \|\| recon.outcome === 'reverted') {` | reachable: gap |  |
| 338:4 | the condition was never true | `if (tokensReceived !== 0n \|\| nonceConsumed) {` | reachable: gap |  |
| 346:32 | operand 1 of 2 never evaluated | `submittedNonce: priv.lastNonce ?? null,` | reachable: gap |  |
| 346:50 | operand 2 of 2 never evaluated | `submittedNonce: priv.lastNonce ?? null,` | reachable: gap |  |
| 355:43 | the `?` arm never ran | `'${tokensReceived !== 0n ? 'this buy received tokens (balanceOf delta != 0)' : 'nonce was consumed (a same-non` | reachable: gap |  |
| 355:95 | the `:` arm never ran | `'${tokensReceived !== 0n ? 'this buy received tokens (balanceOf delta != 0)' : 'nonce was consumed (a same-non` | reachable: gap |  |
| 373:4 | the condition was never true | `if (!reCheck.passed) {` | reachable: gap |  |
| 388:34 | operand 1 of 2 never evaluated | `'${sanitizeReason(reCheck.reason ?? 'unaffordable')}',` | reachable: gap |  |
| 388:52 | operand 2 of 2 never evaluated | `'${sanitizeReason(reCheck.reason ?? 'unaffordable')}',` | reachable: gap |  |
| 407:8 | the condition was never true | `if (!Array.isArray(amountsOut) \|\| amountsOut.length < 2 \|\| amountsOut[1] == null) {` | reachable: gap |  |
| 408:114 | the `?` arm never ran | `throw new Error('getAmountsOut returned a malformed/short array (length ${Array.isArray(amountsOut) ? amountsO` | reachable: gap |  |
| 408:134 | the `:` arm never ran | `throw new Error('getAmountsOut returned a malformed/short array (length ${Array.isArray(amountsOut) ? amountsO` | not reachable (U6) | an amountsOut that is not an array: ethers decodes the router answer into a Result, which is an Array, or throws before this line |
| 430:62 | the `:` arm never ran | `const code = err instanceof FloorRefused ? err.code : 'quote-zero';` | reachable: gap |  |
| 460:84 | the `:` arm never ran | `const intentAtPublic = run.intentId !== null ? getBuyIntent.get(run.intentId) : undefined;` | reachable: gap |  |
| 461:79 | the `:` arm never ran | `const signedPrivately = intentAtPublic ? ownIntentHashes(intentAtPublic) : [];` | reachable: gap |  |
| 462:125 | the `:` arm never ran; operand 1 of 2 never evaluated | `const pinnedNonce: number \| null = signedPrivately.length > 0 && intentAtPublic?.nonce != null ? intentAtPubl` | reachable: gap |  |
| 462:143 | operand 2 of 2 never evaluated | `const pinnedNonce: number \| null = signedPrivately.length > 0 && intentAtPublic?.nonce != null ? intentAtPubl` | reachable: gap |  |
| 463:56 | the `?` arm never ran | `const privateHashesAtNonce = pinnedNonce === null ? [] : signedPrivately.filter((h) => h.nonce === pinnedNonce` | reachable: gap |  |
| 476:8 | the condition was never false | `if (err instanceof BuyGasAboveMaxError) return null;` | reachable: gap |  |
| 514:90 | the nested function `(anonymous_9)` never ran | `const feeOverrides = await publicFeeOverrides(ctx, 'buy', { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.l` | reachable: gap |  |
| 523:137 | the `:` arm never ran | `{ value: amountInWei, gasLimit: publicGasLimit, ...feeOverrides, ...(pinnedNonce !== null ? { nonce: pinnedNon` | reachable: gap |  |
| 562:8 | the condition was never true | `if (settledBuy.kind === 'reverted') {` | reachable: gap |  |
| 571:8 | the condition was never true | `if (settledBuy.kind === 'nonce-consumed') {` | reachable: gap |  |
| 581:23 | operand 1 of 2 never evaluated | `'${settledBuy.hash ?? 'a transaction the bot could not find'}, which is not this buy. Nothing is recorded; ins` | reachable: gap |  |
| 581:42 | operand 2 of 2 never evaluated | `'${settledBuy.hash ?? 'a transaction the bot could not find'}, which is not this buy. Nothing is recorded; ins` | reachable: gap |  |
| 589:12 | the condition was never true | `if (settledBuy.receipt.status !== 1) {` | reachable: gap |  |
| 611:15 | the condition was never true | `} else if (settledBuy.kind !== 'mined') {` | reachable: gap |  |
| 641:4 | the condition was never false | `if (pubTradeId !== null) {` | reachable: gap |  |
| 646:38 | operand 2 of 2 never evaluated | `receipt: mined.receipt ?? null,` | reachable: gap |  |

#### executePartialSell (`src/exit/partialSell.ts:55-559`)

Branches 82/136 covered, nested functions 17/18 run; 50 uncovered ids: 49 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: an anti-rug promotion at each stage (floor, approval, sell), a reorg of the landed partial sell, the DB write lock on the partial row and on the attempt row, an intent-identity position, a zero sell amount, an unsupported DEX, no floor, and a closed monitor.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 110:12 | the condition was never false | `if (heldAtDepth <= (await dustThresholdFor(ctx, tokenAddress, ref))) {` | reachable: gap |  |
| 126:36 | operand 2 of 2 never evaluated | `if (!partialClosePending \|\| outcome.kind === 'relanded') return;` | reachable: gap |  |
| 126:8 | the condition was never false | `if (!partialClosePending \|\| outcome.kind === 'relanded') return;` | reachable: gap |  |
| 138:12 | operand 1 of 2 never evaluated | `if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;` | reachable: gap |  |
| 138:26 | operand 2 of 2 never evaluated | `if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;` | reachable: gap |  |
| 138:8 | the condition was never true; the condition was never false | `if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref))) return;` | reachable: gap |  |
| 143:8 | the condition was never true | `if (partialRowId === null) {` | reachable: gap |  |
| 151:8 | the condition was never true | `if (outcome.kind === 'relanded') {` | reachable: gap |  |
| 159:50 | operand 2 of 2 never evaluated | `const deadlineSec = partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;` | reachable: gap |  |
| 175:8 | the condition was never true | `if (settled === 'landed') {` | reachable: gap |  |
| 177:12 | the condition was never true; the condition was never false | `if (r) updateTradeBlockById.run(r.blockNumber, rowId);` | reachable: gap |  |
| 184:27 | operand 1 of 2 never evaluated | `block: r?.blockNumber ?? null,` | reachable: gap |  |
| 184:45 | operand 2 of 2 never evaluated | `block: r?.blockNumber ?? null,` | reachable: gap |  |
| 192:8 | the condition was never true | `if (!row) return;` | reachable: gap |  |
| 194:8 | the condition was never false | `if (partialRec?.id != null) markExitAttemptReorgedOut(partialRec.id, { hash: info.hash });` | reachable: gap |  |
| 202:108 | the `:` arm never ran | `const stored = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow \| undefined) : undefined` | reachable: gap |  |
| 203:8 | the condition was never false | `if (stored) {` | reachable: gap |  |
| 217:8 | the condition was never true | `if (monitorClosed(state)) {` | reachable: gap |  |
| 238:8 | the condition was never true | `if (actualSellAmount === 0n) {` | reachable: gap |  |
| 248:8 | the condition was never true | `if (!(dex.dexType === 'v3' && feeTier != null) && dex.dexType !== 'v2') {` | reachable: gap |  |
| 252:8 | the condition was never true | `if (ticket.promoted) return yieldToAntiRug('floor');` | reachable: gap |  |
| 254:8 | the condition was never true | `if (!f.ok) {` | reachable: gap |  |
| 289:20 | the condition was never true | `if (ticket.promoted) {` | reachable: gap |  |
| 319:15 | the condition was never false | `} else {` | reachable: gap |  |
| 327:8 | the condition was never true | `if (partialApproved) {` | reachable: gap |  |
| 329:12 | the condition was never true; the condition was never false | `if (!g.ok) {` | reachable: gap |  |
| 374:16 | the condition was never true | `if (ticket.promoted) {` | reachable: gap |  |
| 379:16 | the condition was never true | `if (takeover !== null) pRec.contest(takeover.payload.hashes);` | reachable: gap |  |
| 383:45 | the `?` arm never ran | `leg: takeover !== null ? 'antirug-sell' : 'sell',` | reachable: gap |  |
| 384:44 | the `?` arm never ran | `...(takeover !== null ? { takeover: takeoverInput(takeover, tokenAddress) } : {}),` | reachable: gap |  |
| 389:8 | the condition was never true | `if (yielded \|\| txHash === null) return yieldToAntiRug('sell');` | reachable: gap |  |
| 404:8 | the condition was never false | `if (txHash) {` | reachable: gap |  |
| 413:30 | operand 2 of 2 never evaluated | `txHash: txHash \|\| null,` | reachable: gap |  |
| 432:8 | the condition was never true | `if (intentPartial) {` | reachable: gap |  |
| 435:16 | the condition was never true | `if (txHash) intentPartial.rowId = recordLandedExitSell(pRec.id, partialRow).rowId;` | reachable: gap |  |
| 436:21 | the condition was never false | `else {` | reachable: gap |  |
| 438:20 | the condition was never true; the condition was never false | `if (ins?.lastInsertRowid !== undefined) intentPartial.rowId = Number(ins.lastInsertRowid);` | reachable: gap |  |
| 447:189 | the `?` arm never ran | `'*[EXIT]* \'${tokenAddress}\' (${positionLabel(ref)}): the partial sell ${String(txHash)} landed, but its trad` | reachable: gap |  |
| 447:208 | the `:` arm never ran | `'*[EXIT]* \'${tokenAddress}\' (${positionLabel(ref)}): the partial sell ${String(txHash)} landed, but its trad` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 460:22 | the condition was never false | `if (!monitorClosed(state)) persistMonitorState({ ...state, completedTierIndices: marked });` | reachable: gap |  |
| 462:18 | the `:` arm never ran | `: { rowId: Number(insertTrade.run(partialRow).lastInsertRowid) };` | reachable: gap |  |
| 465:12 | the condition was never true | `if (!txHash) persistMonitorState(state);` | reachable: gap |  |
| 488:19 | the condition was never false | `} else {` | reachable: gap |  |
| 511:8 | the condition was never false | `if (txHash) landedSaleEndsFailures(ctx, tokenAddress, ref);` | reachable: gap |  |
| 516:51 | the `:` arm never ran | `return tier ? sum + tier.percent : sum;` | reachable: gap |  |
| 522:8 | the condition was never true | `if (e instanceof ExitPreemptedByAntiRug) {` | reachable: gap |  |
| 536:12 | the condition was never true; the condition was never false | `if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))` | reachable: gap |  |
| 536:16 | operand 1 of 2 never evaluated | `if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))` | reachable: gap |  |
| 536:39 | operand 2 of 2 never evaluated | `if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))` | reachable: gap |  |
| 536:77 | the nested function `(anonymous_17)` never ran | `if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec!.owns(h)))` | reachable: gap |  |

#### FlashbotsMevStrategy.sendTransaction (`src/submission/mev/flashbots.ts:75-615`)

Branches 87/117 covered, nested functions 12/12 run; 26 uncovered ids: 25 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: a legacy fee market, a takeover nonce (won and lost race), a simulation that reverts, a relay timeout on send and on fan-out, a bundle answer with an error or with no bundle hash, and a stats answer with an error.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 136:99 | operand 2 of 2 never evaluated | `chainPriorityWei = (applyGasMultiplier(feeData.maxPriorityFeePerGas, gasMultiplier) ?? 0n) as bigint;` | reachable: gap |  |
| 138:85 | operand 2 of 2 never evaluated | `const scaledGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 139:61 | the `?` arm never ran | `chainPriorityWei = scaledGasPrice > baseFeeWei ? scaledGasPrice - baseFeeWei : 0n;` | reachable: gap |  |
| 195:18 | the `:` arm never ran | `: Promise.resolve();` | reachable: gap |  |
| 198:20 | the condition was never true | `if (await provider.getTransactionReceipt(result.signedTxHash)) return { kind: 'ours' };` | reachable: gap |  |
| 219:16 | the condition was never false | `if (a.nonce > tk.nonce) {` | reachable: gap |  |
| 241:12 | the condition was never true | `if (raced.kind === 'ours') {` | reachable: gap |  |
| 314:106 | the `?` arm never ran | `const capped = capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, tk !== null ? tk.ceilings.totalWei` | reachable: gap |  |
| 316:55 | the `?` arm never ran | `populatedTx.gasPrice = (tk !== null ? (takeoverBid(tk, capped, 'legacy') as { gasPrice: bigint }) : capped).ga` | reachable: gap |  |
| 368:78 | operand 2 of 2 never evaluated | `maxFeePerGas: populatedTx.maxFeePerGas?.toString() ?? null,` | reachable: gap |  |
| 369:94 | operand 2 of 2 never evaluated | `maxPriorityFeePerGas: populatedTx.maxPriorityFeePerGas?.toString() ?? null,` | reachable: gap |  |
| 384:101 | operand 2 of 2 never evaluated | `throw new Error('Flashbots simulate: tx would revert (${sim.firstRevert.error \|\| sim.firstRevert.revert})');` | reachable: gap |  |
| 394:16 | the condition was never true | `if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));` | reachable: gap |  |
| 411:16 | the condition was never false | `if (broadcast) broadcast.sendStarted = true;` | reachable: gap |  |
| 414:16 | the condition was never true; the condition was never false | `if (!isError(sendErr, 'TIMEOUT')) throw sendErr;` | reachable: gap |  |
| 424:16 | the condition was never true; the condition was never false | `if (broadcast) {` | reachable: gap |  |
| 428:59 | the `?` arm never ran | `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;` | reachable: gap |  |
| 428:76 | the `:` arm never ran | `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;` | reachable: gap |  |
| 436:12 | the condition was never true | `if ('error' in bundle) {` | reachable: gap |  |
| 441:16 | the condition was never true; the condition was never false | `if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));` | reachable: gap |  |
| 450:12 | the condition was never true | `if (!realHash) {` | reachable: gap |  |
| 453:73 | operand 2 of 2 never evaluated | `const submittedNonce = bundle.bundleTransactions[0].nonce ?? a.nonce;` | reachable: gap |  |
| 492:20 | the condition was never true; the condition was never false | `if (!isError(fanoutErr, 'TIMEOUT')) throw fanoutErr;` | reachable: gap |  |
| 547:64 | operand 2 of 2 never evaluated | `block: decided?.receipt?.blockNumber ?? targetBlock,` | reachable: gap |  |
| 565:12 | the condition was never false | `if (bundle.bundleHash) {` | reachable: gap |  |
| 568:20 | the condition was never false | `if (stats && !('error' in stats)) {` | reachable: gap |  |

#### snipeNewV3Pool (`src/execution/snipeV3.ts:79-508`)

Branches 33/45 covered, nested functions 2/2 run; 12 uncovered ids: 12 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: a token already sniped, a refused reservation, no liquidity, a known bad token, a pause set at each of the three checkpoints, an unaffordable entry, and a tax-free evaluation.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 96:4 | the condition was never true | `if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {` | reachable: gap |  |
| 106:4 | the condition was never true | `if (!reserved.reservation) {` | reachable: gap |  |
| 118:4 | the condition was never true | `if (!hasLiquidity) {` | reachable: gap |  |
| 136:4 | the condition was never true | `if (isBad) {` | reachable: gap |  |
| 170:47 | operand 2 of 2 never evaluated | `const taxInfo = evBuy !== undefined && evSell !== undefined ? ' tax: buy ${evBuy}bps sell ${evSell}bps' : '';` | reachable: gap |  |
| 170:70 | the `?` arm never ran | `const taxInfo = evBuy !== undefined && evSell !== undefined ? ' tax: buy ${evBuy}bps sell ${evSell}bps' : '';` | reachable: gap |  |
| 288:8 | the condition was never true | `if (pauseStateCp1.paused === 1) {` | reachable: gap |  |
| 355:12 | the condition was never true | `if (pauseStateCp2.paused === 1) {` | reachable: gap |  |
| 372:8 | the condition was never true | `if (!(await enforceEntryExitAffordability(ctx, targetToken, 'snipe'))) {` | reachable: gap |  |
| 421:12 | the condition was never true | `if (pauseStateCp3.paused === 1) {` | reachable: gap |  |
| 440:32 | operand 2 of 2 never evaluated | `txHash: realHash ?? 'mev_bundle',` | reachable: gap |  |
| 506:37 | operand 2 of 2 never evaluated | `endInFlightBuy(intent?.id ?? null);` | reachable: gap |  |

#### executePublicFallbackSell (`src/exit/publicFallbackV2.ts:35-334`)

Branches 22/32 covered, nested functions 8/15 run; 16 uncovered ids: 15 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: a takeover approval, an existing non-zero allowance (zero-approval first), a requote with no floor, and the anti-rug rebuild.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 44:31 | the nested function `(anonymous_1)` never ran | `onSent: () => void = () => undefined,` | reachable: gap |  |
| 44:4 | the default value was never used | `onSent: () => void = () => undefined,` | reachable: gap |  |
| 66:12 | the condition was never false | `if (e instanceof FloorRefused) return { ok: false, cause: e.message };` | reachable: gap |  |
| 121:79 | the nested function `(anonymous_6)` never ran | `const buildApprove = async (): Promise<TransactionRequest> => ({` | reachable: gap |  |
| 125:16 | the condition was never true | `if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== nul` | reachable: gap |  |
| 125:42 | operand 2 of 2 never evaluated | `if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== nul` | reachable: gap |  |
| 137:16 | the condition was never false | `if (currentAllowance > 0n) {` | reachable: gap |  |
| 151:27 | the condition was never false | `} else {` | reachable: gap |  |
| 164:99 | the nested function `(anonymous_7)` never ran | `const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.` | reachable: gap |  |
| 167:84 | the nested function `(anonymous_8)` never ran | `const buildZero = async (): Promise<TransactionRequest> => ({` | reachable: gap |  |
| 181:94 | the nested function `(anonymous_9)` never ran | `const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: c` | reachable: gap |  |
| 200:8 | the condition was never true | `if (!f.ok) return refuse(f.cause, 'v2-public-fallback-requote');` | reachable: gap |  |
| 270:30 | the nested function `(anonymous_13)` never ran | `alert: (m) => sendCtxAlert(ctx, m),` | reachable: gap |  |
| 289:12 | the condition was never true | `if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the fallback sell through')` | not reachable (U3) | a wallet with no provider: every ChainContext wallet is built connected to the chain HTTP provider (`new ethers.Wallet(key, httpProvider)`, src/chain/context.ts), and the strategies get that wallet |
| 300:76 | the nested function `(anonymous_14)` never ran | `const rebuildAntiRug = async (): Promise<TransactionRequest> => {` | reachable: gap |  |
| 303:16 | the condition was never true; the condition was never false | `if (!g.ok) throw new Error('the V2 fallback rebuild has no usable floor: ${g.cause}');` | reachable: gap |  |

#### snipeNewPair (`src/execution/snipeV2.ts:57-472`)

Branches 32/38 covered, nested functions 2/2 run; 6 uncovered ids: 6 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: a token already sniped, a pause at checkpoints 2 and 3, and a tax-free evaluation.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 70:4 | the condition was never true | `if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {` | reachable: gap |  |
| 122:47 | operand 2 of 2 never evaluated | `const taxInfo = evBuy !== undefined && evSell !== undefined ? ' tax: buy ${evBuy}bps sell ${evSell}bps' : '';` | reachable: gap |  |
| 122:70 | the `?` arm never ran | `const taxInfo = evBuy !== undefined && evSell !== undefined ? ' tax: buy ${evBuy}bps sell ${evSell}bps' : '';` | reachable: gap |  |
| 294:8 | the condition was never true | `if (pauseStateCp2.paused === 1) {` | reachable: gap |  |
| 367:12 | the condition was never true | `if (pauseStateCp3.paused === 1) {` | reachable: gap |  |
| 386:32 | operand 2 of 2 never evaluated | `txHash: realHash ?? 'mev_bundle',` | reachable: gap |  |

#### executePublicFallbackSellV3 (`src/exit/publicFallbackV3.ts:33-271`)

Branches 12/31 covered, nested functions 7/15 run; 21 uncovered ids: 20 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: an allowance below the balance (the approval path, with a takeover and with a non-zero allowance), an estimate failure, a requote with no floor, an upgrade during the fallback, a takeover of the sell, and the anti-rug rebuild.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 59:12 | the condition was never true; the condition was never false | `if (e instanceof FloorRefused) return { ok: false, cause: e.message };` | reachable: gap |  |
| 89:8 | the condition was never true | `if (fallbackAnnounced) return;` | reachable: gap |  |
| 102:4 | the condition was never true | `if (currentAllowance < heldBalance) {` | reachable: gap |  |
| 106:24 | the nested function `(anonymous_4)` never ran | `async () => {` | reachable: gap |  |
| 108:79 | the nested function `(anonymous_5)` never ran | `const buildApprove = async (): Promise<TransactionRequest> => ({` | reachable: gap |  |
| 112:16 | the condition was never true; the condition was never false | `if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== nul` | reachable: gap |  |
| 112:20 | operand 1 of 2 never evaluated | `if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== nul` | reachable: gap |  |
| 112:42 | operand 2 of 2 never evaluated | `if (takeover !== null && (await sendAsTakeover(ctx, takeover, buildApprove, tokenAddress, 'approval')) !== nul` | reachable: gap |  |
| 117:16 | the condition was never true; the condition was never false | `if (currentAllowance > 0n) {` | reachable: gap |  |
| 119:20 | the condition was never true; the condition was never false | `if (estimate !== 'ok') {` | reachable: gap |  |
| 132:99 | the nested function `(anonymous_6)` never ran | `const zeroFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.` | reachable: gap |  |
| 135:84 | the nested function `(anonymous_7)` never ran | `const buildZero = async (): Promise<TransactionRequest> => ({` | reachable: gap |  |
| 149:94 | the nested function `(anonymous_8)` never ran | `const approveFees = await publicFeeOverrides(ctx, approveLeg, { alert: (m) => sendCtxAlert(ctx, m), logSink: c` | reachable: gap |  |
| 165:8 | the condition was never true; the condition was never false | `if (!f.ok) return refuse(f.cause, 'v3-public-fallback-requote');` | reachable: gap |  |
| 203:16 | the nested function `(anonymous_11)` never ran | `floorFor(heldBalance, pct),` | reachable: gap |  |
| 205:12 | the condition was never true | `if (upgraded !== null) {` | reachable: gap |  |
| 220:16 | the condition was never true | `if (taken !== null) {` | reachable: gap |  |
| 230:30 | the nested function `(anonymous_13)` never ran | `alert: (m) => sendCtxAlert(ctx, m),` | reachable: gap |  |
| 240:12 | the condition was never true | `if (!ctx.wallet.provider) throw new Error('the wallet has no provider to broadcast the V3 fallback sell throug` | not reachable (U3) | a wallet with no provider: every ChainContext wallet is built connected to the chain HTTP provider (`new ethers.Wallet(key, httpProvider)`, src/chain/context.ts), and the strategies get that wallet |
| 246:76 | the nested function `(anonymous_14)` never ran | `const rebuildAntiRug = async (): Promise<TransactionRequest> => {` | reachable: gap |  |
| 249:16 | the condition was never true; the condition was never false | `if (quote === null) throw new Error('the V3 fallback rebuild has no usable quote for its floor');` | reachable: gap |  |

#### PassthroughMevStrategy.sendTransaction (`src/submission/mev/passthrough.ts:74-394`)

Branches 71/89 covered, nested functions 6/7 run; 15 uncovered ids: 13 reachable (27-24 gap tests), 2 not reachable by the harness.

How 27-24 reaches the gaps: a takeover whose nonce moved (lost race, with and without stopOnLostRace), a broadcast refused outright, a reverted settle, and an antirug-takeover-due settle.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 125:99 | operand 2 of 2 never evaluated | `chainPriorityWei = (applyGasMultiplier(feeData.maxPriorityFeePerGas, gasMultiplier) ?? 0n) as bigint;` | reachable: gap |  |
| 127:85 | operand 2 of 2 never evaluated | `const scaledGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 145:12 | the condition was never true | `if (tk !== null && a.nonce !== tk.nonce) {` | reachable: gap |  |
| 147:16 | the condition was never true; the condition was never false | `if (a.nonce > tk.nonce) {` | reachable: gap |  |
| 150:126 | the nested function `(anonymous_5)` never ran | `{ op: 'tx.takeover.lost-race', nonce: tk.nonce, latest: a.nonce, prior: tk.priorHashes.map((hash) => ({ hash }` | reachable: gap |  |
| 154:20 | the condition was never true; the condition was never false | `if (tk.stopOnLostRace) throw new TakeoverLostRaceError(tk.nonce, null);` | reachable: gap |  |
| 242:12 | the condition was never true | `if (!sendProvider) throw new Error('passthrough: the wallet has no provider to broadcast through');` | not reachable (U3) | a wallet with no provider: every ChainContext wallet is built connected to the chain HTTP provider (`new ethers.Wallet(key, httpProvider)`, src/chain/context.ts), and the strategies get that wallet |
| 263:16 | the condition was never true | `if (!broadcastMayHaveLanded(sendErr)) {` | reachable: gap |  |
| 266:20 | the condition was never true; the condition was never false | `if (tk !== null) tk.withdrawSigned(signedHash);` | reachable: gap |  |
| 327:67 | the `:` arm never ran | `requestedBy: leg === 'buy' ? 'buy.snipe' : 'sell',` | reachable: gap |  |
| 332:12 | the condition was never true | `if (settled.kind === 'lost-race') {` | reachable: gap |  |
| 340:16 | the condition was never true; the condition was never false | `if (tk?.stopOnLostRace) throw new TakeoverLostRaceError(settled.nonce, settled.hash);` | reachable: gap |  |
| 345:12 | the condition was never true | `if (settled.kind === 'antirug-takeover-due') {` | reachable: gap |  |
| 348:60 | operand 3 of 3 never evaluated | `if (tk !== null && (settled.kind === 'mined' \|\| settled.kind === 'reverted')) tk.settle({ status: 'taken', h` | reachable: gap |  |
| 365:12 | the condition was never false | `if (settled.kind === 'reverted') {` | reachable: gap |  |

#### BloxrouteMevStrategy.sendTransaction (`src/submission/mev/bloxroute.ts:94-402`)

Branches 40/61 covered, nested functions 8/8 run; 18 uncovered ids: 17 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: a relay error answer, a legacy fee answer, a takeover lost race, and a cancellation outcome other than landed.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 112:108 | operand 2 of 2 never evaluated | `const gasCeilingWei = await enforceGasPriceCeiling({ chain: this.chain }, market, broadcast?.leg ?? 'buy', {` | reachable: gap |  |
| 143:86 | operand 2 of 2 never evaluated | `const scaledChainGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 150:100 | operand 2 of 2 never evaluated | `const cfg = buildReconcileConfig(settingsEnv(), sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain)` | reachable: gap |  |
| 153:77 | operand 2 of 2 never evaluated | `const gasCeilingKnob = gasPriceCeiling(this.chain, broadcast?.leg ?? 'buy').knob;` | reachable: gap |  |
| 174:12 | the condition was never false | `if (r.kind === 'bid') return (r.bid as { gasPrice: bigint }).gasPrice;` | reachable: gap |  |
| 185:52 | the condition was never true | `for (const h of tk.priorHashes) if (await provider.getTransactionReceipt(h)) return { kind: 'lost-race', hash:` | reachable: gap |  |
| 197:16 | the condition was never false | `if (a.nonce > tk.nonce) {` | reachable: gap |  |
| 215:12 | the condition was never true | `if (decided.kind === 'lost-race') {` | reachable: gap |  |
| 327:16 | the condition was never false | `if (broadcast) broadcast.sendStarted = true;` | reachable: gap |  |
| 351:16 | the condition was never true | `if (data.error) {` | reachable: gap |  |
| 366:16 | the condition was never true; the condition was never false | `if (relayErr instanceof Error && relayErr.message.startsWith('bloXroute error:')) {` | reachable: gap |  |
| 366:20 | operand 1 of 2 never evaluated | `if (relayErr instanceof Error && relayErr.message.startsWith('bloXroute error:')) {` | reachable: gap |  |
| 366:49 | operand 2 of 2 never evaluated | `if (relayErr instanceof Error && relayErr.message.startsWith('bloXroute error:')) {` | reachable: gap |  |
| 368:20 | the condition was never true; the condition was never false | `if (relayed.length > 0 && relayed[relayed.length - 1].hash === signedTxHash) relayed.pop();` | reachable: gap |  |
| 368:24 | operand 1 of 2 never evaluated | `if (relayed.length > 0 && relayed[relayed.length - 1].hash === signedTxHash) relayed.pop();` | reachable: gap |  |
| 368:46 | operand 2 of 2 never evaluated | `if (relayed.length > 0 && relayed[relayed.length - 1].hash === signedTxHash) relayed.pop();` | reachable: gap |  |
| 370:20 | the condition was never true; the condition was never false | `if (tk !== null) tk.withdrawSigned(signedTxHash);` | reachable: gap |  |
| 399:12 | the condition was never true | `if (landedHash !== undefined) return landedHash;` | reachable: gap |  |

#### signAndSubmit (`src/submission/mev/flashbots.ts:271-599`)

Branches 47/70 covered, nested functions 5/5 run; 19 uncovered ids: 19 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: the same relay faults as its parent, FlashbotsMevStrategy.sendTransaction.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 314:106 | the `?` arm never ran | `const capped = capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, tk !== null ? tk.ceilings.totalWei` | reachable: gap |  |
| 316:55 | the `?` arm never ran | `populatedTx.gasPrice = (tk !== null ? (takeoverBid(tk, capped, 'legacy') as { gasPrice: bigint }) : capped).ga` | reachable: gap |  |
| 368:78 | operand 2 of 2 never evaluated | `maxFeePerGas: populatedTx.maxFeePerGas?.toString() ?? null,` | reachable: gap |  |
| 369:94 | operand 2 of 2 never evaluated | `maxPriorityFeePerGas: populatedTx.maxPriorityFeePerGas?.toString() ?? null,` | reachable: gap |  |
| 384:101 | operand 2 of 2 never evaluated | `throw new Error('Flashbots simulate: tx would revert (${sim.firstRevert.error \|\| sim.firstRevert.revert})');` | reachable: gap |  |
| 394:16 | the condition was never true | `if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));` | reachable: gap |  |
| 411:16 | the condition was never false | `if (broadcast) broadcast.sendStarted = true;` | reachable: gap |  |
| 414:16 | the condition was never true; the condition was never false | `if (!isError(sendErr, 'TIMEOUT')) throw sendErr;` | reachable: gap |  |
| 424:16 | the condition was never true; the condition was never false | `if (broadcast) {` | reachable: gap |  |
| 428:59 | the `?` arm never ran | `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;` | reachable: gap |  |
| 428:76 | the `:` arm never ran | `broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;` | reachable: gap |  |
| 436:12 | the condition was never true | `if ('error' in bundle) {` | reachable: gap |  |
| 441:16 | the condition was never true; the condition was never false | `if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));` | reachable: gap |  |
| 450:12 | the condition was never true | `if (!realHash) {` | reachable: gap |  |
| 453:73 | operand 2 of 2 never evaluated | `const submittedNonce = bundle.bundleTransactions[0].nonce ?? a.nonce;` | reachable: gap |  |
| 492:20 | the condition was never true; the condition was never false | `if (!isError(fanoutErr, 'TIMEOUT')) throw fanoutErr;` | reachable: gap |  |
| 547:64 | operand 2 of 2 never evaluated | `block: decided?.receipt?.blockNumber ?? targetBlock,` | reachable: gap |  |
| 565:12 | the condition was never false | `if (bundle.bundleHash) {` | reachable: gap |  |
| 568:20 | the condition was never false | `if (stats && !('error' in stats)) {` | reachable: gap |  |

#### decideIntent (`src/execution/intents.ts:35-220`)

Branches 44/56 covered, nested functions 4/4 run; 12 uncovered ids: 11 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: a claimed intent, an intent with no nonce, a takeover hash at the intent nonce, a scan that finds a foreign transaction at the nonce, and an intent with a validity window.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 37:4 | the condition was never true | `if (row.state === 'claimed') {` | reachable: gap |  |
| 115:47 | operand 2 of 2 never evaluated | `takenBy: t.takeover?.by ?? null,` | reachable: gap |  |
| 137:8 | the condition was never true | `if (intentNonce === null) return { kind: 'open', why: 'no nonce recorded' };` | reachable: gap |  |
| 143:82 | the `:` arm never ran | `const lastHash = hashes.length ? hashes[hashes.length - 1].hash : null;` | reachable: gap |  |
| 144:78 | operand 2 of 2 never evaluated | `return await recordLandedIntent(ctx, row, { hash: lastHash ?? 'unconfirmed', block: null, held: true, received` | reachable: gap |  |
| 150:12 | the condition was never true | `if (scan.found && !ours.has(scan.hash.toLowerCase()) && balance === 0n) {` | reachable: gap |  |
| 150:68 | operand 3 of 3 never evaluated | `if (scan.found && !ours.has(scan.hash.toLowerCase()) && balance === 0n) {` | reachable: gap |  |
| 164:52 | operand 2 of 2 never evaluated | `const depth = ctx.chain.confirmDepth ?? 3;` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 167:12 | the condition was never true | `if (head - since >= 2 * depth) {` | reachable: gap |  |
| 179:59 | operand 2 of 3 never evaluated | `const timePassed = row.valid_until_ts === null \|\| (latestBlock !== null && latestBlock.timestamp > row.valid` | reachable: gap |  |
| 179:83 | operand 3 of 3 never evaluated | `const timePassed = row.valid_until_ts === null \|\| (latestBlock !== null && latestBlock.timestamp > row.valid` | reachable: gap |  |
| 210:214 | the `:` arm never ran | `'*[BUY MAY STILL LAND]* \'${row.token}\' on ${ctx.chain.name}: a buy signed before the restart could still lan` | reachable: gap |  |

#### controlRoutes (`src/api/routes/controls.ts:89-319`)

Branches 18/32 covered, nested functions 10/10 run; 14 uncovered ids: 10 reachable (27-24 gap tests), 4 not reachable by the harness.

How 27-24 reaches the gaps: a bad trade id, an unknown trade, a trade whose chain is not running, an executeFullSell that throws, a failed emergency start, pause and resume that fail, and pause bodies with missing or unknown fields.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 101:8 | the condition was never true | `if (isNaN(tradeId)) {` | reachable: gap |  |
| 111:12 | the condition was never true | `if (!trade) {` | reachable: gap |  |
| 118:12 | the condition was never true | `if (!ctx) {` | reachable: gap |  |
| 157:45 | operand 2 of 2 never evaluated | `const why = report.reason ?? 'not sold (see the log)';` | reachable: gap |  |
| 167:71 | the `?` arm never ran | `error: 'Force sell failed: ' + (err instanceof Error ? err.message : String(err)),` | reachable: gap |  |
| 167:85 | the `:` arm never ran | `error: 'Force sell failed: ' + (err instanceof Error ? err.message : String(err)),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 204:84 | the `?` arm never ran | `error: 'Emergency sell failed to start: ' + (err instanceof Error ? err.message : String(err)),` | reachable: gap |  |
| 204:98 | the `:` arm never ran | `error: 'Emergency sell failed to start: ' + (err instanceof Error ? err.message : String(err)),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 245:84 | the `:` arm never ran | `const rawPausedBy = typeof body.pausedBy === 'string' ? body.pausedBy : 'manual';` | reachable: gap |  |
| 246:80 | the `:` arm never ran | `const pausedBy = ALLOWED_PAUSED_BY.has(rawPausedBy) ? rawPausedBy : 'manual';` | reachable: gap |  |
| 247:78 | the `:` arm never ran | `const rawReason = typeof body.reason === 'string' ? body.reason : 'manual operator pause';` | reachable: gap |  |
| 260:66 | the `?` arm never ran | `error: 'Pause failed: ' + (err instanceof Error ? err.message : String(err)),` | reachable: gap |  |
| 260:80 | the `:` arm never ran | `error: 'Pause failed: ' + (err instanceof Error ? err.message : String(err)),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 280:81 | the `:` arm never ran | `error: 'Resume failed: ' + (err instanceof Error ? err.message : String(err)),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |

#### pollExitStrategy (`src/exit/pollStrategy.ts:189-405`)

Branches 51/57 covered, nested functions 1/1 run; 6 uncovered ids: 6 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: a closed monitor, a legacy exit_state row with no probe amount (seeded before a restart), and token decimals that cannot be read.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 202:4 | the condition was never true | `if (monitorClosed(state)) return 'exited';` | reachable: gap |  |
| 204:4 | the condition was never true | `if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);` | reachable: gap |  |
| 206:42 | operand 2 of 2 never evaluated | `const probe = state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount);` | reachable: gap |  |
| 208:4 | the condition was never false | `if (state.probeAmountRaw !== undefined && state.tokenDecimals === undefined && decimals !== null) {` | reachable: gap |  |
| 214:39 | the `?` arm never ran | `const quoted = decimals === null ? null : await boundedProbePrice(ctx, dex, tokenAddress, feeTier, probe, deci` | reachable: gap |  |
| 242:4 | the condition was never false | `if (decimals !== null) state.lastQuote = { pricePerToken: currentPrice, decimals, at: Date.now() };` | reachable: gap |  |

#### signAndSettle (`src/submission/mev/passthrough.ts:160-377`)

Branches 45/56 covered, nested functions 3/3 run; 9 uncovered ids: 8 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: the same faults as its parent, PassthroughMevStrategy.sendTransaction.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 242:12 | the condition was never true | `if (!sendProvider) throw new Error('passthrough: the wallet has no provider to broadcast through');` | not reachable (U3) | a wallet with no provider: every ChainContext wallet is built connected to the chain HTTP provider (`new ethers.Wallet(key, httpProvider)`, src/chain/context.ts), and the strategies get that wallet |
| 263:16 | the condition was never true | `if (!broadcastMayHaveLanded(sendErr)) {` | reachable: gap |  |
| 266:20 | the condition was never true; the condition was never false | `if (tk !== null) tk.withdrawSigned(signedHash);` | reachable: gap |  |
| 327:67 | the `:` arm never ran | `requestedBy: leg === 'buy' ? 'buy.snipe' : 'sell',` | reachable: gap |  |
| 332:12 | the condition was never true | `if (settled.kind === 'lost-race') {` | reachable: gap |  |
| 340:16 | the condition was never true; the condition was never false | `if (tk?.stopOnLostRace) throw new TakeoverLostRaceError(settled.nonce, settled.hash);` | reachable: gap |  |
| 345:12 | the condition was never true | `if (settled.kind === 'antirug-takeover-due') {` | reachable: gap |  |
| 348:60 | operand 3 of 3 never evaluated | `if (tk !== null && (settled.kind === 'mined' \|\| settled.kind === 'reverted')) tk.settle({ status: 'taken', h` | reachable: gap |  |
| 365:12 | the condition was never false | `if (settled.kind === 'reverted') {` | reachable: gap |  |

#### scheduleConfirmBlocksGate (`src/anti-rug/signals/confirmGate.ts:40-200`)

Branches 26/37 covered, nested functions 4/4 run; 11 uncovered ids: 9 reachable (27-24 gap tests), 2 not reachable by the harness.

How 27-24 reaches the gaps: a repeated block number, a position unregistered while the gate waits, failed re-reads past retryBlocks, a de-trip, a re-entry after the gate ended, and a retry.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 82:8 | the condition was never true | `if (lastBlock !== null && currentBlock <= lastBlock) return;` | reachable: gap |  |
| 88:12 | the condition was never true | `if (!isRegistered(position)) {` | reachable: gap |  |
| 112:16 | the condition was never true | `if (failedReads > retryBlocks) {` | reachable: gap |  |
| 116:56 | the `?` arm never ran | `err: err instanceof Error ? err.message : String(err),` | reachable: gap |  |
| 116:70 | the `:` arm never ran | `err: err instanceof Error ? err.message : String(err),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 135:66 | the `:` arm never ran | `err: err instanceof Error ? err.message : String(err),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 149:12 | the condition was never true | `if (!reTripped) {` | reachable: gap |  |
| 154:67 | the `?` arm never ran | `originalSignals: 'signals' in evaluation ? evaluation.signals : undefined,` | reachable: gap |  |
| 154:88 | the `:` arm never ran | `originalSignals: 'signals' in evaluation ? evaluation.signals : undefined,` | reachable: gap |  |
| 172:8 | the condition was never true | `if (done) return;` | reachable: gap |  |
| 177:8 | the condition was never true | `if (retry) {` | reachable: gap |  |

#### BloxrouteMevStrategy.settleOpenNonce (`src/submission/mev/bloxroute.ts:423-567`)

Branches 22/38 covered, nested functions 8/10 run; 15 uncovered ids: 11 reachable (27-24 gap tests), 4 not reachable by the harness.

How 27-24 reaches the gaps: each settle outcome of the cancel (lost race, reverted, antirug-takeover-due), a settle with no broadcast handle, and a relayed transaction that lands.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 435:61 | the `:` arm never ran | `const errText = err instanceof Error ? err.message : String(err);` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 436:8 | the condition was never true | `if (currentNonceLockScope(this.chain.name, wallet.address) === null) {` | not reachable (U4) | settleOpenNonce outside the nonce lock: it is called only from sendTransaction, which runs inside the caller's withNonceLock, so the scope is never null |
| 439:87 | the nested function `(anonymous_13)` never ran | `{ op: 'bloxroute.cancel.unlocked', nonce, relayed: atNonce.map((r) => ({ hash: r.hash })) },` | not reachable (U4) | the log callback inside the :436 branch above, which cannot run (same reason) |
| 444:38 | operand 2 of 2 never evaluated | `const leg = broadcast?.leg ?? 'buy';` | reachable: gap |  |
| 473:121 | operand 2 of 2 never evaluated | `onSigned: cancelOnSigned(broadcast, nonce, currentNonceLockScope(this.chain.name, wallet.address)?.op ?? 'unlo` | not reachable (U4) | the `?? 'unlocked'` of the same scope read, never null for the same reason |
| 477:12 | the condition was never true | `if (!broadcast) return;` | reachable: gap |  |
| 483:12 | the condition was never true | `if (!broadcast) return;` | reachable: gap |  |
| 488:85 | the nested function `(anonymous_18)` never ran | `const relayedLanded = (hash: string, receipt: TransactionReceipt): string => {` | reachable: gap |  |
| 494:12 | the condition was never true; the condition was never false | `if (broadcast?.finality) {` | reachable: gap |  |
| 511:16 | the condition was never true | `if (settled.hash.toLowerCase() === last.hash.toLowerCase()) return relayedLanded(settled.hash, settled.receipt` | reachable: gap |  |
| 518:12 | case 2 of 6 never ran | `case 'lost-race':` | reachable: gap |  |
| 520:16 | the condition was never true; the condition was never false | `if (settled.receipt.status === 1) return relayedLanded(settled.hash, settled.receipt);` | reachable: gap |  |
| 527:12 | case 3 of 6 never ran | `case 'reverted':` | reachable: gap |  |
| 528:16 | the condition was never true; the condition was never false | `if (settled.hash.toLowerCase() === last.hash.toLowerCase()) {` | reachable: gap |  |
| 562:12 | case 6 of 6 never ran | `case 'antirug-takeover-due':` | reachable: gap |  |

#### decideExitAttempt (`src/exit/attempts.ts:90-250`)

Branches 61/71 covered, nested functions 12/12 run; 10 uncovered ids: 9 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: missing receipts, an attempt preempted by an anti-rug takeover, an attempt with no nonce, and several decided nonces.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 113:8 | the condition was never false | `if (resolveExitAttempt(row.id, state, outcome))` | reachable: gap |  |
| 130:12 | the condition was never true | `if (!receipt) continue;` | reachable: gap |  |
| 132:12 | the condition was never true | `if (receipt.status === 1 && receiptSoldToken(receipt, row.token, ctx.wallet.address))` | reachable: gap |  |
| 136:99 | operand 2 of 2 never evaluated | `return done('preempted-by-antirug', { takeoverHash: t.hash, takenBy: t.takeover?.by ?? null, nonce: row.nonce,` | reachable: gap |  |
| 142:12 | the condition was never true | `if (!receipt) continue;` | reachable: gap |  |
| 150:8 | the condition was never true | `if (row.nonce === null) return { kind: 'open', why: 'no nonce recorded' };` | reachable: gap |  |
| 161:8 | the condition was never true | `if (ownNonces.length === 0) ownNonces.push(row.nonce);` | reachable: gap |  |
| 213:56 | operand 2 of 2 never evaluated | `const depth = ctx.chain.confirmDepth ?? 3;` | not reachable (U2) | a `??` default whose left side the types make non-null: `ChainConfig.confirmDepth` and `ChainConfig.blockTimeMs` are required numbers set by the chain registry, and `applyGasMultiplier` returns null only for a null fee, while `feeMarketBaseWei` returns a bigint |
| 227:12 | the condition was never false | `if (latestBlock === undefined) latestBlock = await ctx.httpProvider.getBlock('latest');` | reachable: gap |  |
| 242:64 | the `:` arm never ran | `return done('not-landed', decided.length === 1 ? last : { ...last, perNonce: decided });` | reachable: gap |  |

#### delegatesOnlyToImplementationSlot (`src/safety/honeypot/proxyProof.ts:167-303`)

Branches 86/149 covered, nested functions 4/4 run; 59 uncovered ids: 59 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: crafted proxy bytecode served by the harness code table for each case: the step budget, running off the end, a bad opcode, a loop, PUSH0, stack under- and overflow, SWAP, CALLCODE, DELEGATECALL to a non-slot address, a computed and an invalid jump, ISZERO and NOT folding, AND, SHR, DIV and MUL folding of the slot value, and an unmodelled opcode.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 174:53 | the `?` arm never ran | `'${pc}:${stack.map((w) => (w.k === 'const' ? w.v.toString(16) : w.k === 'impl' ? 'i' : 'u')).join(',')}';` | reachable: gap |  |
| 174:89 | the `?` arm never ran | `'${pc}:${stack.map((w) => (w.k === 'const' ? w.v.toString(16) : w.k === 'impl' ? 'i' : 'u')).join(',')}';` | reachable: gap |  |
| 182:12 | the condition was never true | `if (++steps > PROOF_STEP_BUDGET) return false;` | reachable: gap |  |
| 183:12 | the condition was never true | `if (pc >= size) break; // running off the end is STOP` | reachable: gap |  |
| 185:12 | the condition was never true | `if (Number.isNaN(op)) return false;` | reachable: gap |  |
| 189:16 | the condition was never true | `if (seen.has(k)) break;` | reachable: gap |  |
| 196:40 | the `?` arm never ran | `const n = op === 0x5f ? 0 : op - 0x5f;` | reachable: gap |  |
| 198:16 | the condition was never true | `if (stack.length >= 1024) break;` | reachable: gap |  |
| 199:54 | the `?` arm never ran | `stack.push({ k: 'const', v: n === 0 ? 0n : BigInt('0x${data}') });` | reachable: gap |  |
| 205:16 | the condition was never true | `if (stack.length < d \|\| stack.length >= 1024) break;` | reachable: gap |  |
| 210:12 | the condition was never true | `if (op >= 0x90 && op <= 0x9f) {` | reachable: gap |  |
| 212:16 | the condition was never true; the condition was never false | `if (stack.length < d + 1) break;` | reachable: gap |  |
| 218:12 | the condition was never true | `if (op === 0xf2) return false; // CALLCODE: foreign code on the token's storage, never the proxy's own delegat` | reachable: gap |  |
| 220:16 | the condition was never true | `if (stack.length < 6) break;` | reachable: gap |  |
| 222:16 | the condition was never false | `if (!isImpl(args[1])) return false;` | reachable: gap |  |
| 228:43 | the `?` arm never ran | `const need = op === 0x56 ? 1 : 2;` | reachable: gap |  |
| 229:16 | the condition was never true | `if (stack.length < need) break;` | reachable: gap |  |
| 231:16 | the condition was never false | `if (op === 0x57) stack.pop();` | reachable: gap |  |
| 232:16 | the condition was never true | `if (target.k !== 'const') return false; // a computed jump the proof cannot follow` | reachable: gap |  |
| 234:16 | the condition was never false | `if (op === 0x57) {` | reachable: gap |  |
| 240:16 | the condition was never true; the condition was never false | `if (!(to < BigInt(size) && dests.has(Number(to)))) break; // an invalid jump ends execution` | reachable: gap |  |
| 240:22 | operand 1 of 2 never evaluated | `if (!(to < BigInt(size) && dests.has(Number(to)))) break; // an invalid jump ends execution` | reachable: gap |  |
| 240:43 | operand 2 of 2 never evaluated | `if (!(to < BigInt(size) && dests.has(Number(to)))) break; // an invalid jump ends execution` | reachable: gap |  |
| 245:16 | the condition was never true | `if (stack.length < 1) break;` | reachable: gap |  |
| 247:87 | the `?` arm never ran | `stack.push(slot.k === 'const' && slot.v === IMPLEMENTATION_SLOT_WORD ? { k: 'impl' } : UNKNOWN);` | reachable: gap |  |
| 252:16 | the condition was never true | `if (stack.length < 1) break;` | reachable: gap |  |
| 254:105 | the `:` arm never ran | `if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v ` | reachable: gap |  |
| 254:16 | the condition was never true | `if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v ` | reachable: gap |  |
| 254:80 | the `?` arm never ran | `if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v ` | reachable: gap |  |
| 254:93 | the `?` arm never ran | `if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v ` | reachable: gap |  |
| 254:98 | the `:` arm never ran | `if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v ` | reachable: gap |  |
| 270:16 | the condition was never true | `if (stack.length < 2) break;` | reachable: gap |  |
| 274:16 | the condition was never true | `if (a.k === 'const' && b.k === 'const') {` | reachable: gap |  |
| 276:20 | the condition was never true; the condition was never false | `if (v !== null) out = { k: 'const', v };` | reachable: gap |  |
| 277:23 | the condition was never true | `} else if (op === 0x16) {` | reachable: gap |  |
| 279:47 | the `?` arm never ran | `const [w, m] = isImpl(a) ? [a, b] : [b, a];` | reachable: gap |  |
| 279:56 | the `:` arm never ran | `const [w, m] = isImpl(a) ? [a, b] : [b, a];` | reachable: gap |  |
| 280:20 | the condition was never true; the condition was never false | `if (isImpl(w) && m.k === 'const' && (m.v & ADDRESS_MASK) === ADDRESS_MASK) out = w;` | reachable: gap |  |
| 280:24 | operand 1 of 3 never evaluated | `if (isImpl(w) && m.k === 'const' && (m.v & ADDRESS_MASK) === ADDRESS_MASK) out = w;` | reachable: gap |  |
| 280:37 | operand 2 of 3 never evaluated | `if (isImpl(w) && m.k === 'const' && (m.v & ADDRESS_MASK) === ADDRESS_MASK) out = w;` | reachable: gap |  |
| 280:45 | operand 3 of 3 never evaluated | `if (isImpl(w) && m.k === 'const' && (m.v & ADDRESS_MASK) === ADDRESS_MASK) out = w;` | reachable: gap |  |
| 281:23 | the condition was never true | `} else if (op === 0x1c && a.k === 'const' && a.v === 0n && isImpl(b)) {` | reachable: gap |  |
| 281:75 | operand 4 of 4 never evaluated | `} else if (op === 0x1c && a.k === 'const' && a.v === 0n && isImpl(b)) {` | reachable: gap |  |
| 283:23 | the condition was never true | `} else if (op === 0x04 && isImpl(a) && b.k === 'const' && b.v === 1n) {` | reachable: gap |  |
| 283:42 | operand 2 of 4 never evaluated | `} else if (op === 0x04 && isImpl(a) && b.k === 'const' && b.v === 1n) {` | reachable: gap |  |
| 283:55 | operand 3 of 4 never evaluated | `} else if (op === 0x04 && isImpl(a) && b.k === 'const' && b.v === 1n) {` | reachable: gap |  |
| 283:74 | operand 4 of 4 never evaluated | `} else if (op === 0x04 && isImpl(a) && b.k === 'const' && b.v === 1n) {` | reachable: gap |  |
| 285:105 | operand 6 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:124 | operand 7 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:23 | the condition was never true | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:44 | operand 2 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:57 | operand 3 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:76 | operand 4 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 285:92 | operand 5 of 7 never evaluated | `} else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) \|\| (isImpl(b) && a.k === 'const' && ` | reachable: gap |  |
| 286:38 | the `?` arm never ran | `out = isImpl(a) ? a : b; // MUL by 1` | reachable: gap |  |
| 286:42 | the `:` arm never ran | `out = isImpl(a) ? a : b; // MUL by 1` | reachable: gap |  |
| 293:12 | the condition was never true | `if (effect === undefined) return false; // an opcode the proof does not model` | reachable: gap |  |
| 295:12 | the condition was never true | `if (stack.length < pops) break;` | reachable: gap |  |
| 297:12 | the condition was never true | `if (stack.length + pushes > 1024) break;` | reachable: gap |  |

#### recordAttemptFromChain (`src/exit/attemptRecord.ts:61-199`)

Branches 45/50 covered, nested functions 3/3 run; 5 uncovered ids: 5 reachable (27-24 gap tests), 0 not reachable by the harness.

How 27-24 reaches the gaps: an attempt with no trade id, a missing exit_state row, an insert that finds the row already there, an intent-identity position, and a buy row no longer pending.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 94:12 | the condition was never true | `if (row.trade_id === null) return;` | reachable: gap |  |
| 106:12 | the condition was never true | `if (!stored) return;` | reachable: gap |  |
| 128:8 | the condition was never false | `if (rec.inserted)` | reachable: gap |  |
| 159:8 | the condition was never true | `if (ref.kind !== 'trade') {` | reachable: gap |  |
| 171:12 | the condition was never false | `if (buy && buy.status === 'pending') updateTradeStatusById.run('sold', row.trade_id);` | reachable: gap |  |

#### dispatchAntiRugExit (`src/anti-rug/exitTrigger.ts:205-394`)

Branches 20/29 covered, nested functions 2/4 run; 11 uncovered ids: 10 reachable (27-24 gap tests), 1 not reachable by the harness.

How 27-24 reaches the gaps: an intent-identity position with no baseline source, an evaluation with no signals, a tripped circuit breaker, a failing alert and a throwing sell.

| id | What the real-path suite never saw | Source at that line | Verdict | Reason (not reachable) |
|---|---|---|---|---|
| 218:128 | operand 2 of 2 never evaluated | `const intentFields = position.kind === 'intent' ? { position: positionKey(position), baselineSource: opts.base` | reachable: gap |  |
| 237:72 | the `:` arm never ran | `signals: 'signals' in evaluation ? evaluation.signals : undefined,` | reachable: gap |  |
| 247:30 | the nested function `(anonymous_5)` never ran | `(err: unknown) => {` | reachable: gap |  |
| 262:72 | the `:` arm never ran | `lastSignals: 'signals' in evaluation ? evaluation.signals : undefined,` | reachable: gap |  |
| 273:31 | operand 2 of 2 never evaluated | `pool: opts.pool ?? null,` | reachable: gap |  |
| 274:38 | operand 2 of 2 never evaluated | `block: opts.eventBlock ?? null,` | reachable: gap |  |
| 275:43 | operand 2 of 2 never evaluated | `rugEventId: opts.rugEventId ?? null,` | reachable: gap |  |
| 285:4 | the condition was never true | `if (isCircuitBreakerTripped(chain)) {` | reachable: gap |  |
| 356:58 | the `:` arm never ran | `err: err instanceof Error ? err.message : String(err),` | not reachable (U1) | a value thrown here that is not an Error object: src/ throws only Error objects, and ethers, better-sqlite3, Node and the harness faults (which reach the code through ethers) reject only with Errors |
| 368:39 | the nested function `(anonymous_7)` never ran | `).catch((alertErr: unknown) => {` | reachable: gap |  |
| 383:68 | the `:` arm never ran | `lastSignals: 'signals' in evaluation ? evaluation.signals : undefined,` | reachable: gap |  |

