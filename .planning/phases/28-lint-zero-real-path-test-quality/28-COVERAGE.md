# Phase 28 branch coverage per money-path area (TEST-10, AC-35 to AC-37)

Measured once by plan 28-50 on the rewritten unit, integration and real-path suites.

- **Source measured:** HEAD `446fa51c`. No file under `src/` changed since; the global 70% floor was already out of `vitest.config.ts`.
- **Run:** 547 test files, 3151 tests, 12.6 minutes (unit 110 s, integration 41 s, realpath 603 s). 3149 passed and 2 failed: `domainLayout.test.ts` "AC-3" and `dotenvSrcSkip.test.ts` "in src/, only the env loader names dotenv" passed the unit project's 5 s limit. Both only parse source text, 2.4 s and 4 s in the W3 gate and more with coverage on. They run no `src/` code, so the measurement is complete. Both now carry a 30 s limit.
- **Judged by:** `node scripts/check-coverage-floors.ts <report>`; covered over total branch arms, unrounded, each area alone.

## Per area

| Area | Folder | Files | Arms | Covered | Uncovered | Percent |
|---|---|---:|---:|---:|---:|---:|
| buy | `src/execution/` | 24 | 895 | 724 | 171 | 80.8939% |
| exit | `src/exit/` | 37 | 1447 | 1285 | 162 | 88.8044% |
| anti-rug | `src/anti-rug/` | 26 | 950 | 715 | 235 | 75.2632% |
| nonce | `src/infra/concurrency/` | 4 | 322 | 264 | 58 | 81.9876% |
| submission | `src/submission/` | 27 | 1366 | 1221 | 145 | 89.3851% |

On Windows `test/unit/guards/singleton.test.ts` imports six modules under another letter case, and the report then lists those files twice. The gate counts a file once, under its name on disk, with the arms either copy covered.

### After 28-52

Measured once by merging the 28-52 blobs into the run above (no file under `src/` changed). The approved unreachable arms are left out, as the gate counts them.

| Area | Arms | Covered | Percent | Reachable rows closed | Not reached |
|---|---:|---:|---:|---:|---:|
| buy | 831 | 828 | 99.6390% | 104 of 107 | 3 |
| exit | 1357 | 1352 | 99.6315% | 67 of 72 | 5 |
| anti-rug | 833 | 716 | 85.9544% | 28-53 | |
| nonce | 289 | 265 | 91.6955% | 28-53 | |
| submission | 1274 | 1222 | 95.9184% | 28-53 | |

Each buy and exit row below names its test under `test/realpath/` and the start of its case name. The 8 rows no real path reaches say **not reached** with the reason; they are not on the approved list and wait for the operator. No approved arm turned out to be covered.

### After 28-53

Measured once by merging the 28-53 blobs into the same run (no file under `src/` changed since). `scripts/check-coverage-floors.ts` exits 0.

| Area | Arms | Covered | Percent | Reachable rows closed (28-53) | Not reached (28-53) |
|---|---:|---:|---:|---:|---:|
| buy | 831 | 828 | 99.6390% | (28-52) | |
| exit | 1357 | 1352 | 99.6315% | (28-52) | |
| anti-rug | 839 | 830 | 98.9273% | 109 of 118 | 9 |
| nonce | 289 | 289 | 100.0000% | 25 of 25 | 0 |
| submission | 1275 | 1271 | 99.6863% | 49 of 53 | 4 |

All 22 rows the operator sent back are covered. The 13 rows no real path reaches say **not reached (28-53)** with the reason; they are not on the approved list and wait for the operator. Seven approved arms turned out to be covered by the new tests: their entries left `scripts/coverage-unreachable.json` (389 of the 396 stay), and their rows say so.

## Adding new tests to this measurement (28-52, 28-53)

The blobs are in `C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs/` (`unit.json`, `integration.json`, `realpath.json`) and the merged report is in `C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged/coverage-final.json`. Run only the new test files, each run with its own blob name:

```bash
node node_modules/vitest/vitest.mjs run --project realpath <files> --coverage --coverage.reporter=json --coverage.reportsDirectory=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/single-28-52 --reporter=default --reporter=blob --outputFile.blob=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs/28-52.json
```

Then merge (no test runs again) and judge:

```bash
node node_modules/vitest/vitest.mjs --merge-reports=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs --coverage --coverage.reporter=json --coverage.reportOnFailure --coverage.reportsDirectory=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged
node scripts/check-coverage-floors.ts C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged/coverage-final.json
```

The merge exits 1 while `unit.json` holds the two timed-out cases; `--coverage.reportOnFailure` makes it write the report anyway. The blobs hold only while `src/` stays at the source measured above.

## Classification of the 771 uncovered arms

One row per arm below. **reachable** means a real-path test can run it: 28-52 writes the buy and exit tests, 28-53 the anti-rug, nonce and submission tests. In doubt an arm is reachable. Rows with the same scenario stand together, and one test case covers them. **(money)** marks the scenarios nearest to money: a buy or sell signed twice, not at all, at the wrong price, or a held position left without protection. **proposed unreachable** marks the 396 arms the operator approved on 2026-12-22 (D-25); `scripts/coverage-unreachable.json` holds these keys with status `approved`, which the gate leaves out of the count (396 as approved; 389 since 28-53, see "After 28-53"). The operator sent 22 other proposals back to be tested: 12 for a refused block listener of the rug watcher and 10 wallet-lock guards. Their rows are **reachable** now and belong to 28-53.

How a test reaches those 22: `test/realpath/triage/AUD-ANTIRUG-037.test.ts` already makes `on('block')` reject for the confirm gate, and the V3 grace watcher, the escape ticker and the rug-event ticker install their listener the same way. The lock guards are direct cases on the real `withNonceLock`, as in `test/realpath/nonceLock.test.ts`.

| Area | Arms | Covered | Percent | Approved unreachable | Percent without them | Reachable | of them money | Needed for 90% with them | Needed for 90% without them |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| buy | 895 | 724 | 80.89% | 64 | 87.12% | 107 | 58 | 82 | 24 |
| exit | 1447 | 1285 | 88.80% | 90 | 94.69% | 72 | 69 | 18 | 0 |
| anti-rug | 950 | 715 | 75.26% | 117 | 85.83% | 118 | 81 | 140 | 35 |
| nonce | 322 | 264 | 81.99% | 33 | 91.35% | 25 | 14 | 26 | 0 |
| submission | 1366 | 1221 | 89.39% | 92 | 95.84% | 53 | 48 | 9 | 0 |

- With the approved arms left out, buy still needs 24 more covered arms (107 are reachable) and anti-rug 35 (118 are reachable). Exit, nonce and submission are above 90% already; their reachable arms are still tested.
- **Phase 27's approved lists:** 105 of the 418 proposals were arms the operator approved there (marked in their rows). One of them, `confirmGate.ts` `installFailed#if (gate.done)#0`, is among the 22 sent back; D-25 replaces its approval. Phase 27's other ids are covered by a test now, belong to files outside the five areas, or (one arm) are judged again: `confirmGate.ts` "the same block number arrives twice" is reachable, because a node whose block number goes back by one causes it. The same event reaches `escape.ts` and `rugEvents.ts`.
- **Code nothing calls:** `classifyWaitError` (`src/submission/mev/bids.ts:62`, 21 arms) and `clearExitMonitor` (`src/infra/concurrency/exitManager.ts:349`, 6 arms) have no caller in `src/`. They are approved as unreachable (D-25) and stay in place.
- **To check in 28-52, not proven by a test:** when a position held in memory gets its trades row while its exit runs (`monitor.ts` lines 265 and 277, `nonClosing.ts` line 181), the exit keeps the position's old identity. Read from the code: an exit that then fails starts a second price poll under the old identity (`nonClosing.ts:213`, `monitor.ts:200-277`), and an exit that sells leaves the new trades row `pending` (`positionMemory.ts:279-286`). It would be S3: it needs a refused trades write that clears in the middle of an exit, and no sale is lost. If the test shows it, 28-52 registers it under section 8 of the execution rules. **Outcome (28-52): confirmed, S3, registered as AUD-EXIT-057** (owner phase 29) with two knownBug cases in `test/realpath/triage/AUD-EXIT-057.test.ts`; the exit failures counted in memory are also lost at the move.

## buy (`src/execution/`): 171 uncovered arms

### src/execution/affordabilityGate.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 95 | `enforceEntryExitAffordability#result.reason ?? 'unaffordable'#1` | proposed unreachable: the affordability check always names a reason when it refuses (src/risk/affordability.ts:214-252) (approved in Phase 27) |

### src/execution/armPosition.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 115 | `approveAtBuy#if (amount <= 0n)#0` | reachable (money): the balance read after the buy lands answers 0 (a lagging node). **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the balance read right after the buy still answers 0 |
| 122 | `approveAtBuy#if (result.kind === 'sent-public')#0` | proposed unreachable: approve-at-buy never passes publicSettle 'caller', the only way to get 'sent-public' (src/execution/armPosition.ts:121, src/submission/privateApproval.ts:222) |

### src/execution/buyFinality.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 81 | `skipBuyNoFloor#err instanceof FloorRefused ? err.code : 'quote-failed'#0` | reachable (money): the snipe's price quote answers 0. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, is skipped by name with one alert |
| 107 | `onFinality#if (tradeId === null)#0` | reachable: the buy is reorged out before its trades row exists, and the row is never written. **Covered (28-52):** `modules/buy/buyReorg.test.ts`, has no row for the repair to act on |
| 125 | `onFinality#if (receipt && receipt.status === 1)#0` | reachable (money): a reorged-out buy lands again while the repair watches it (once before and once after the pending alert). **Covered (28-52):** `modules/buy/buyReorg.test.ts`, after the operator was told it is out; before the repair looked |
| 125 | `onFinality#receipt && receipt.status === 1#1` | reachable (money): a reorged-out buy lands again while the repair watches it (once before and once after the pending alert). **Covered (28-52):** `modules/buy/buyReorg.test.ts`, after the operator was told it is out; before the repair looked |
| 130 | `onFinality#if (pendingAlerted)#0` | reachable (money): a reorged-out buy lands again while the repair watches it (once before and once after the pending alert). **Covered (28-52):** `modules/buy/buyReorg.test.ts`, after the operator was told it is out |
| 130 | `onFinality#if (pendingAlerted)#1` | reachable (money): a reorged-out buy lands again while the repair watches it (once before and once after the pending alert). **Covered (28-52):** `modules/buy/buyReorg.test.ts`, before the repair looked |
| 145 | `onFinality#if (balance > baselineBalance)#0` | reachable (money): a reorged-out buy, but the wallet still holds the token. **Covered (28-52):** `modules/buy/buyReorg.test.ts`, is kept as a held position |
| 83 | `skipBuyNoFloor#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 227 | `emitSnipeFailClean#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |

### src/execution/buyRecord.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 35 | `readBuyRecordInputs#if (!receipt)#0` | reachable: the buy receipt is not visible yet when the buy is recorded. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the buy receipt is not visible when the gas is read |
| 61 | `reportBuyRecordGaps#if (inputs.gasUnrecorded === 'no-receipt')#0` | reachable: the buy receipt is not visible yet when the buy is recorded. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the buy receipt is not visible when the gas is read |
| 36 | `readBuyRecordInputs#if (typeof receipt.gasUsed !== 'bigint' \|\| typeof receipt.gasPrice !== 'bigint')#0` | reachable: the node's buy receipt carries no effectiveGasPrice. **not reached (28-52):** ethers fills a missing effectiveGasPrice with 0n (node_modules/ethers/lib.esm/providers/provider.js:684-692), so `receipt.gasPrice` is always a bigint; the buy's gas is then recorded as 0, the cause AUD-TX-077 describes for the receipt decoder |
| 90 | `recordBuyGas#if (!receipt)#0` | reachable: a recovered buy's receipt is gone again when its gas is read. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, its receipt is gone again when the gas is read |
| 56 | `writeLandedBuy#intentId !== null ? insertTradeAndLinkIntent(intentId, row, also) : insertTradeInTransaction(row, also)#1` | proposed unreachable: every caller passes the intent id its own in-lock insert returned (src/execution/snipeV2.steps.ts:277, snipeV3.steps.ts:340, deliberateRecord.ts:33) |

### src/execution/buyState.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 33 | `drainInFlightBuys#if (inFlightBuys.size === 0)#1` | reachable: shutdown while a buy is in flight, once finishing in time and once not. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, a buy in flight that finishes in time |
| 42 | `reportInFlightBuysLeft#if (inFlightBuys.size === 0)#0` | reachable: shutdown while a buy is in flight, once finishing in time and once not. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, a buy in flight that finishes in time |
| 42 | `reportInFlightBuysLeft#if (inFlightBuys.size === 0)#1` | reachable: shutdown while a buy is in flight, once finishing in time and once not. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, is named as left to the next start |
| 76 | `claimBuy#if (isShuttingDown())#0` | reachable: a launch arrives after the shutdown began. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, a launch seen after it began is not bought |
| 177 | `refuseIfTokenHeld#if (isTokenSniped.get(t, ctx.chain.name))#0` | reachable (money): the token gets a trades row while the buy waits for the wallet lock. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, its token got a trades row while it waited |
| 251 | `holdWhileBuyCanLand#row.valid_until_ts === null \|\| (latest !== null && latest.timestamp > row.valid_until_ts)#1` | reachable (money): a signed buy with a swap deadline throws after its send while the deadline is still ahead. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, keeps the wallet lock until the deadline passed |
| 251 | `holdWhileBuyCanLand#row.valid_until_ts === null \|\| (latest !== null && latest.timestamp > row.valid_until_ts)#2` | reachable (money): a signed buy with a swap deadline throws after its send while the deadline is still ahead. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, keeps the wallet lock until the deadline passed |
| 211 | `reportBuyPreempted#cause.takeoverHash ?? null#1` | proposed unreachable: every 'nonce-takeover' error carries the takeover hash (bloxroute.steps.ts:441, passthrough.steps.ts:239, deliberateBuy.steps.publicleg.ts:323) |
| 240 | `holdWhileBuyCanLand#if (row.nonce === null)#0` | proposed unreachable: a signed intent always has a nonce: the only writer of 'signed' sets both (src/infra/db/buyIntents.ts:151) |

### src/execution/closedRecords.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 33 | `tick#if (!now \|\| now.trade_id !== null \|\| isShuttingDown())#0` | reachable: shutdown while the closed records of a position still cannot be written. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, the closed records that cannot be written are not tried again |
| 58 | `tick#if (isShuttingDown())#0` | reachable: shutdown while the closed records of a position still cannot be written. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, the closed records that cannot be written are not tried again |
| 73 | `reconcileClosedBeforeRowIntents#if (!ctx)#0` | reachable: restart with a closed-before-row intent of a chain that is now disabled. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, intents of a chain that is not enabled at this start |
| 93 | `closedRecordsFromChain#if (r && r.status === 1)#1` | reachable: restart with a closed-before-row intent whose buy receipt the node does not have (one hash, then all). **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells; no buy receipt is visible for any hash |
| 98 | `closedRecordsFromChain#if (!buy)#0` | reachable: restart with a closed-before-row intent whose buy receipt the node does not have (one hash, then all). **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells; no buy receipt is visible for any hash |
| 101 | `closedRecordsFromChain#m && m[1] !== 'no-sell' ? m[1] : null#1` | reachable: restart with a closed-before-row intent that names no sell. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, a close that names no sell |
| 104 | `closedRecordsFromChain#fullHash ? [[fullHash, 'sell'] as const] : []#1` | reachable: restart with a closed-before-row intent that names no sell. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, a close that names no sell |
| 102 | `closedRecordsFromChain#m?.[2] ? m[2].split(',') : []#0` | reachable: restart with a closed-before-row intent that names partial sells, one receipt missing. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 106 | `closedRecordsFromChain#if (!r)#0` | reachable: restart with a closed-before-row intent that names partial sells, one receipt missing. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 28 | `startClosedRecordWriter#if (closedWriters.has(row.id))#0` | proposed unreachable: a closed intent gets one writer: at boot for old ones (closedRecords.ts:84), at its close for this process's own (intentArm.ts:403) |
| 100 | `closedRecordsFromChain#row.resolution_reason ?? ''#1` | proposed unreachable: the rows are selected by resolution_reason LIKE 'closed-before-row:%', so it is never null (src/infra/db/buyIntents.ts:261) |
| 122 | `closedRecordsFromChain#row.pool_type ?? 'v2'#1` | proposed unreachable: every intent insert stores the pool type (submitBuy.ts:164, deliberateBuy.steps.ts:175) |

### src/execution/deliberateBuy.steps.publicleg.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 73 | `deliberatePublicLeg#reCheck.reason ?? 'unaffordable'#1` | proposed unreachable: the affordability check always names a reason when it refuses (src/risk/affordability.ts:214-252) (approved in Phase 27) |
| 97 | `deliberatePublicLeg#run.intentId !== null ? getBuyIntent.get(run.intentId) : undefined#1` | proposed unreachable: the public leg runs only after the private leg set the intent id (deliberateBuy.ts:143) (approved in Phase 27) |
| 98 | `deliberatePublicLeg#intentAtPublic ? ownIntentHashes(intentAtPublic) : []#1` | proposed unreachable: the intent row is gone only if someone deletes it by hand (approved in Phase 27) |
| 160 | `deliberatePublicLeg#if (pubTradeId !== null)#1` | proposed unreachable: recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) (approved in Phase 27) |
| 165 | `deliberatePublicLeg#mayBeMissing(mined.receipt) ?? null#1` | proposed unreachable: a mined settle answer always carries its receipt (type SettleOutcome, src/submission/settleTakeover.ts:144) (approved in Phase 27) |
| 206 | `publicLegFloor#Array.isArray(amountsOut) ? amountsOut.length : 'n/a'#1` | proposed unreachable: ethers decodes getAmountsOut into an array or throws first (approved in Phase 27) |
| 228 | `publicLegFloor#err instanceof FloorRefused ? err.code : 'quote-zero'#1` | proposed unreachable: the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) (approved in Phase 27) |
| 375 | `publicLegLanded#if (settledBuy.kind !== 'mined')#0` | proposed unreachable: the deliberate public leg passes no upgrade signal, so only 'mined' is left here (deliberateBuy.steps.publicleg.ts:290-375) (approved in Phase 27) |

### src/execution/deliberateBuy.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 101 | `privateLegFloor#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 223 | `reconcilePrivateLeg#if (lateTradeId !== null)#1` | proposed unreachable: recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) (approved in Phase 27) |
| 119 | `intentHook#if (id === null)#0` | proposed unreachable: the intent row is written inside the lock before the first signature (deliberateBuy.steps.ts:170) (approved in Phase 27) |
| 210 | `reconcilePrivateLeg#recon.hash ?? priv.lastSignedHash#1` | proposed unreachable: an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) (approved in Phase 27) |
| 228 | `reconcilePrivateLeg#recon.receipt ?? null#1` | proposed unreachable: an 'included' answer always carries its receipt (src/submission/mev/inclusion.ts:193) (approved in Phase 27) |

### src/execution/deliberateBuy.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 135 | `deliberateBuyBody#if (privTradeId !== null)#1` | proposed unreachable: recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) (approved in Phase 27) |

### src/execution/deliberateConfirm.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 64 | `open#if (rl \|\| ended)#0` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 64 | `open#if (rl \|\| ended)#1` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 64 | `open#rl \|\| ended#0` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 64 | `open#rl \|\| ended#1` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 68 | `open#if (w)#0` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 68 | `open#if (w)#1` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 80 | `readLine#if (lines.length > 0)#0` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 80 | `readLine#if (lines.length > 0)#1` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 81 | `readLine#if (ended)#0` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 81 | `readLine#if (ended)#1` | reachable: the operator types the confirmation into the process's own input: lines before and after they are asked for, then end of input. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, lines typed on the process's standard input |
| 118 | `checkDeliberateBuyGuards#if (buyClaims.has(buyClaimKey(ctx.chain.name, instruction.token)))#0` | reachable (money): deliberate buy while a snipe of the same token is in progress. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, a snipe of the same token is in progress |
| 204 | `confirmDeliberateBuy#if (v.refusals.includes('claimed'))#0` | reachable (money): deliberate buy while a snipe of the same token is in progress. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, a snipe of the same token is in progress |
| 136 | `checkDeliberateBuyGuards#isShuttingDown() ? 'shutting-down' : 'chain-stopped'#0` | reachable: deliberate buy after the shutdown began. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, a shutdown began: refused |
| 230 | `confirmDeliberateBuy#line === null ? ' (end of input)' : ''#0` | reachable: end of input at the override question. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, at the question whether to override a guard |
| 274 | `confirmDeliberateBuy#line === null ? [] : line.trim().split(/\s+/)#0` | reachable: end of input at the confirmation question. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, at the confirmation: refused |
| 282 | `confirmDeliberateBuy#line === null ? 'no confirmation (end of input)' : 'the confirmation line does not match'#0` | reachable: end of input at the confirmation question. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, at the confirmation: refused |
| 283 | `confirmDeliberateBuy#line === null ? 'end of input' : 'the line does not match'#0` | reachable: end of input at the confirmation question. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, at the confirmation: refused |
| 308 | `refuse#if (alertCtx)#0` | reachable: deliberate buy names a chain that is not enabled. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the instruction's chain is not enabled |
| 314 | `runDeliberateBuy#if (!ctx)#0` | reachable: deliberate buy names a chain that is not enabled. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the instruction's chain is not enabled |
| 308 | `refuse#if (alertCtx)#1` | reachable: deliberate buy on a bot started with an empty chain list (ENABLED_CHAINS is only a comma). **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the bot runs no chain at all |
| 358 | `runDeliberateBuy#if (err instanceof DeliberateBuyRefused)#0` | reachable (money): a deliberate buy is refused at the signature (paused while it waited for the wallet). **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the bot is paused while it waits for the wallet |
| 362 | `runDeliberateBuy#if (isBuyPreempted(err) && (err.cause as { via?: string } \| undefined)?.via === 'nonce-takeover')#1` | reachable (money): a deliberate buy gives the wallet up to an anti-rug exit before anything of it can land. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the node fails before anything is signed |
| 372 | `runDeliberateBuy#if (isBuyPreempted(err))#0` | reachable (money): a deliberate buy gives the wallet up to an anti-rug exit before anything of it can land. **not reached (28-52):** a preemption without `via: 'nonce-takeover'` ends inside executeDeliberateBuy as null (src/execution/deliberateBuy.ts:124-126); the only one that leaves it carries that `via` (src/execution/deliberateBuy.steps.publicleg.ts:319-324) |
| 372 | `runDeliberateBuy#if (isBuyPreempted(err))#1` | reachable: a deliberate buy fails with a node error. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the node fails before anything is signed |
| 388 | `runDeliberateBuy#err instanceof Error ? err.message : String(err)#0` | reachable: a deliberate buy fails with a node error. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the node fails before anything is signed |
| 388 | `runDeliberateBuy#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 147 | `releaseDeliberateHold#if (!verdict)#0` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 197 | `confirmDeliberateBuy#verdict ? null : deliberateHeldReason(ctx, instruction.token)#1` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 198 | `confirmDeliberateBuy#if (held)#0` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 200 | `confirmDeliberateBuy#verdict ?? (held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail } : { passed: true, refusals: evaluateDeliberateBuyGuards(ctx, instruction, { state: deliberateGuardState(ctx) }), claim: null, reservation: null })#1` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 201 | `confirmDeliberateBuy#held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail } : { passed: true, refusals: evaluateDeliberateBuyGuards(ctx, instruction, { state: deliberateGuardState(ctx) }), claim: null, reservation: null }#0` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 201 | `confirmDeliberateBuy#held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail } : { passed: true, refusals: evaluateDeliberateBuyGuards(ctx, instruction, { state: deliberateGuardState(ctx) }), claim: null, reservation: null }#1` | proposed unreachable: the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |
| 212 | `confirmDeliberateBuy#v.heldDetail ?? 'the chain still holds this token'#1` | proposed unreachable: a 'held' refusal always carries its detail (deliberateConfirm.ts:128) |
| 219 | `confirmDeliberateBuy#DELIBERATE_GUARD_TEXT[guard] ?? guard#1` | proposed unreachable: every guard name has a text in the same file (deliberateConfirm.ts:153, src/risk/riskManager.ts:467) |
| 241 | `confirmDeliberateBuy#DELIBERATE_GUARD_TEXT[guard] ?? guard [2]#1` | proposed unreachable: every guard name has a text in the same file (deliberateConfirm.ts:153, src/risk/riskManager.ts:467) |
| 319 | `runDeliberateBuy#if (!dex)#0` | proposed unreachable: every chain template has V2 DEXes (src/chain/templates.ts:17-212) |
| 337 | `` runDeliberateBuy#ctx.chain.explorerUrl ? `${ctx.chain.explorerUrl}/tx/${txHash}` : txHash#1 `` | proposed unreachable: every chain template has an explorer address (src/chain/templates.ts:40-229) |

### src/execution/deliberateExecute.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 116 | `deliberateOutcomeAfterError#if (d.kind === 'open' \|\| d.kind === 'held' \|\| d.kind === 'intent')#0` | reachable (money): a deliberate buy gives the wallet up to an anti-rug exit before anything of it can land. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, the node fails while the buy's outcome is read |
| 148 | `deliberateOutcomeAfterError#if (d.kind === 'recovered' \|\| d.kind === 'held')#0` | reachable (money): a deliberate buy landed, but the step after the send threw: found by its receipt, and once by its balance only. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, found by its receipt; found by the balance only |
| 149 | `deliberateOutcomeAfterError#if (d.kind === 'held')#0` | reachable (money): a deliberate buy landed, but the step after the send threw: found by its receipt, and once by its balance only. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, found by the balance only |
| 149 | `deliberateOutcomeAfterError#if (d.kind === 'held')#1` | reachable (money): a deliberate buy landed, but the step after the send threw: found by its receipt, and once by its balance only. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, found by its receipt; found by the balance only |
| 157 | `deliberateOutcomeAfterError#trade?.tx_hash ?? null#0` | reachable (money): a deliberate buy landed, but the step after the send threw: found by its receipt, and once by its balance only. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, found by its receipt; found by the balance only |
| 159 | `deliberateOutcomeAfterError#if (d.kind === 'intent')#0` | reachable (money): a deliberate buy landed, the send step threw and the trades table refuses the row. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, while the trades table refuses its row |
| 161 | `deliberateOutcomeAfterError#getBuyIntent.get(id) ?? row [2]#0` | reachable (money): a deliberate buy landed, the send step threw and the trades table refuses the row. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, while the trades table refuses its row |
| 162 | `deliberateOutcomeAfterError#own.at(-1)?.hash ?? null#0` | reachable (money): a deliberate buy landed, the send step threw and the trades table refuses the row. **Covered (28-52):** `modules/buy/deliberateOutcome.test.ts`, while the trades table refuses its row |
| 129 | `deliberateOutcomeAfterError#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 144 | `deliberateOutcomeAfterError#err instanceof Error ? err.message : String(err) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 85 | `settleDeliberateIntent#if (!row \|\| !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state))#0` | proposed unreachable: nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |
| 114 | `deliberateOutcomeAfterError#if (unresolved)#1` | proposed unreachable: nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |
| 142 | `deliberateOutcomeAfterError#if (!unresolved)#0` | proposed unreachable: nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |
| 107 | `deliberateOutcomeAfterError#if (!row)#0` | proposed unreachable: the intent row is gone only if someone deletes it by hand |
| 139 | `deliberateOutcomeAfterError#getBuyIntent.get(id) ?? row#1` | proposed unreachable: the intent row is gone only if someone deletes it by hand |
| 161 | `deliberateOutcomeAfterError#getBuyIntent.get(id) ?? row [2]#1` | proposed unreachable: the intent row is gone only if someone deletes it by hand |
| 157 | `deliberateOutcomeAfterError#trade?.tx_hash ?? null#1` | proposed unreachable: the recovered trade row was written with its hash a moment before (intentArm.ts:101) |
| 162 | `deliberateOutcomeAfterError#own.at(-1)?.hash ?? null#1` | proposed unreachable: this answer comes only for a signed intent, which has at least one hash (buyIntents.ts:151) |

### src/execution/deliberateGuards.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 139 | `refuseDeliberateAtSign#if (isShuttingDown())#0` | reachable (money): shutdown before a deliberate buy's first and next signature. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, a shutdown begins while it waits for the wallet |
| 185 | `refuseDeliberateAttempt#if (isShuttingDown())#0` | reachable (money): shutdown before a deliberate buy's first and next signature. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, a shutdown begins: no second attempt |
| 186 | `refuseDeliberateAttempt#if (isChainStopped(ctx.chain.name))#0` | reachable (money): the chain is stopped from the dashboard between two private attempts of a deliberate buy. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the chain is stopped from the dashboard |
| 190 | `refuseDeliberateAttempt#state.breakerTripped ? 'circuit-breaker' : null#0` | reachable (money): the circuit breaker trips between two private attempts of a deliberate buy. **Covered (28-52):** `modules/buy/deliberateStep.test.ts`, the chain's anti-rug circuit breaker trips |

### src/execution/deliberateRecord.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 39 | `recordDeliberateBuy#mayBeMissing(txHash) ?? 'mev_bundle'#1` | proposed unreachable: every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) (approved in Phase 27) |

### src/execution/intentArm.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 120 | `recordLandedIntent#landed.held ? { kind: 'held', tradeId } : { kind: 'recovered', tradeId }#0` | reachable (money): a buy found by balance only is armed in memory, then its trades row is written. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, found by the balance only (no receipt yet) |
| 304 | `rebindIntentPosition#if (!held)#1` | reachable (money): a buy found by balance only is armed in memory, then its trades row is written. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, found by the balance only (no receipt yet) |
| 128 | `recordLandedIntent#if (dex && row.pair_or_pool)#1` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 221 | `armUnderIntent#if (!dex)#0` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 318 | `attempt#if (!dex)#0` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 139 | `recordLandedIntent#readBaseline ? (id: number): void => { persistLpBaseline(id, readBaseline); } : undefined#1` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 204 | `recordLandedIntent#if (!readBaseline)#0` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 159 | `recordLandedIntent#if (!now \|\| !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(now.state))#0` | reachable (money): the position closes while the watcher's re-check of its intent waits on a read. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the position closes while its re-check waits on the node |
| 278 | `armUnderIntent#if (baseline && pool)#1` | reachable (money): a landed buy armed in memory whose pool read fails, then its row is written. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, its pool cannot be read: only the exit monitor runs |
| 285 | `seedReboundPosition#if (armed.baseline)#1` | reachable (money): a landed buy armed in memory whose pool read fails, then its row is written. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, its pool cannot be read: only the exit monitor runs |
| 284 | `seedReboundPosition#if (state)#1` | reachable (money): a landed buy armed in memory whose exit monitor could not start, then its row is written. **not reached (28-52):** the intent's monitor state is set at the end of startExitMonitor (src/exit/monitor.ts:87-182), whose chain reads are caught, and no row is written for the intent before that returned (src/execution/intentArm.ts:277) |
| 316 | `attempt#if (!trade \|\| trade.action !== 'buy' \|\| trade.status !== 'pending')#0` | reachable (money): the position closes while its arming is being retried. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the position closes before the next try |
| 343 | `attempt#if (!getRegisteredPositions(ctx.chain.name).some((p) => positionKey(p.ref) === positionKey(ref)))#1` | reachable (money): arming fails after the anti-rug registration and is retried. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, anti-rug's own checkpoint write fails after the registration |
| 368 | `run#if (isShuttingDown())#0` | reachable (money): shutdown while arming is being retried. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, the arming of a recovered buy that keeps failing |
| 170 | `recordLandedIntent#landed.balance?.toString() ?? null#1` | proposed unreachable: a held-without-receipt buy is always reported with its balance (src/execution/intents.ts:76) |
| 180 | `recordLandedIntent#landed.balance?.toString() ?? 'some'#1` | proposed unreachable: a held-without-receipt buy is always reported with its balance (src/execution/intents.ts:76) |
| 393 | `onIntentPositionClosed#if (!row \|\| !armed)#0` | proposed unreachable: the arming record is stored before the close hook is registered (intentArm.ts:262-265) |

### src/execution/intentCommon.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 73 | `intentDex#storedPositionDex(ctx, row) ?? undefined#1` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 125 | `snapshotRecoveredBaseline#if (!dex \|\| !row.pair_or_pool)#0` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 125 | `snapshotRecoveredBaseline#!dex \|\| !row.pair_or_pool#0` | reachable (money): restart with an unresolved buy intent whose DEX is no longer configured (rows written and refused). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, the 3 cases of "a recovered buy whose DEX is no longer configured" |
| 125 | `snapshotRecoveredBaseline#if (!dex \|\| !row.pair_or_pool)#1` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 125 | `snapshotRecoveredBaseline#!dex \|\| !row.pair_or_pool#1` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 130 | `snapshotRecoveredBaseline#row.pool_type === 'v3' ? row.fee_tier : null#0` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 130 | `snapshotRecoveredBaseline#row.pool_type === 'v3' ? row.fee_tier : null#1` | reachable (money): restart recovery of a landed buy whose pool read fails once (V2 and V3). **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, $dexType: the row is written without a baseline |
| 83 | `receivedInReceipt#if (l.address.toLowerCase() !== token.toLowerCase() \|\| l.topics.length < 3 \|\| to === undefined \|\| l.topics[0] !== ERC20_TRANSFER_TOPIC)#0` | reachable: the buy receipt also holds another contract's log and a token transfer to someone else (a tax wallet). **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the receipt also holds another contract's transfer |
| 84 | `receivedInReceipt#if (ethers.getAddress(ethers.dataSlice(to, 12)).toLowerCase() !== wallet.toLowerCase())#0` | reachable (money): the buy receipt also holds another contract's log and a token transfer to someone else (a tax wallet). **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the receipt also holds another contract's transfer |
| 97 | `aboveDust#scaled > 1n ? scaled : 1n#1` | reachable (money): a held token with 4 or fewer decimals. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, its nonce is used and no receipt is visible, a 4-decimal token |
| 153 | `readBuyGas#r ? (r.gasUsed * r.gasPrice).toString() : null#1` | reachable: the buy receipt is not visible when a closed position's gas is read. **Covered (28-52):** `modules/buy/buyRecord.test.ts`, the buy receipt is not visible when they are written |
| 166 | `sentInReceipt#if (l.address.toLowerCase() !== token.toLowerCase() \|\| l.topics.length < 3 \|\| from === undefined \|\| l.topics[0] !== ERC20_TRANSFER_TOPIC)#1` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 166 | `sentInReceipt#l.address.toLowerCase() !== token.toLowerCase() \|\| l.topics.length < 3 \|\| from === undefined \|\| l.topics[0] !== ERC20_TRANSFER_TOPIC#1` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 166 | `sentInReceipt#l.address.toLowerCase() !== token.toLowerCase() \|\| l.topics.length < 3 \|\| from === undefined \|\| l.topics[0] !== ERC20_TRANSFER_TOPIC#2` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 166 | `sentInReceipt#l.address.toLowerCase() !== token.toLowerCase() \|\| l.topics.length < 3 \|\| from === undefined \|\| l.topics[0] !== ERC20_TRANSFER_TOPIC#3` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 167 | `sentInReceipt#if (ethers.getAddress(ethers.dataSlice(from, 12)).toLowerCase() !== wallet.toLowerCase())#0` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 167 | `sentInReceipt#if (ethers.getAddress(ethers.dataSlice(from, 12)).toLowerCase() !== wallet.toLowerCase())#1` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 171 | `sentInReceipt#seen ? sum : null#0` | reachable: restart with a closed-before-row intent whose sell receipt holds the token's transfer among other logs. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, two buy hashes, one sell and two partial sells |
| 188 | `factoryPool#if (dex.dexType === 'v3')#0` | reachable (money): restart with a V3 position that has no stored pool: the factory is asked. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, is asked of the V3 factory with its fee tier |
| 189 | `factoryPool#if (feeTier === null)#1` | reachable (money): restart with a V3 position that has no stored pool: the factory is asked. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, is asked of the V3 factory with its fee tier |
| 189 | `factoryPool#if (feeTier === null)#0` | reachable (money): restart with an old V3 row that has no fee tier. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, an old row with no fee tier |
| 208 | `factoryPool#if (!pool \|\| /^0x0{40}$/i.test(pool))#0` | reachable (money): restart with a position whose DEX factory knows no pool. **Covered (28-52):** `modules/buy/intentRecovery.test.ts`, a factory that knows no pool |
| 116 | `recoveredTradeRow#row.pool_type ?? 'v2'#1` | proposed unreachable: every intent insert stores the pool type (submitBuy.ts:164, deliberateBuy.steps.ts:175) |
| 95 | `aboveDust#if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)#0` | proposed unreachable: decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |

### src/execution/intents.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 65 | `receiptDecision#t.takeover?.by ?? null#1` | proposed unreachable: every takeover hash is stored with who took it (src/submission/txSettle.steps.replace.ts:311) (approved in Phase 27) |

### src/execution/intents.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 133 | `reconcileBuyIntents#if (!ctx)#0` | reachable: restart with an unresolved intent of a chain that is now disabled. **Covered (28-52):** `modules/buy/closedBeforeRow.test.ts`, intents of a chain that is not enabled at this start |
| 160 | `tick#if (isShuttingDown())#0` | reachable: shutdown while an intent is being watched. **Covered (28-52):** `modules/buy/buyShutdown.test.ts`, the re-check of an open intent stops |
| 62 | `decideIntent#if (intentNonce === null)#0` | proposed unreachable: a signed intent always has a nonce (src/infra/db/buyIntents.ts:151) (approved in Phase 27) |
| 75 | `decideIntent#hashes.at(-1)?.hash ?? null#1` | proposed unreachable: the buy's own hash is always stored before any takeover or cancel hash (approved in Phase 27) |
| 76 | `decideIntent#lastHash ?? 'unconfirmed'#1` | proposed unreachable: the buy's own hash is always stored before any takeover or cancel hash (approved in Phase 27) |
| 152 | `watchIntent#if (watchedIntents.has(id))#0` | proposed unreachable: each intent is handed to the watcher once: from the boot list, or by its own buy's outcome (intents.ts:148, snipeOutcome.ts:130-140, deliberateExecute.ts) |

### src/execution/snipeOutcome.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 35 | `signedAttempts#if (!intent \|\| intent.id === null)#0` | reachable (money): a snipe fails inside the lock before its intent row exists. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, the head read before its intent row fails |
| 88 | `settleSnipeAfterError#o.intent?.id != null ? getBuyIntent.get(o.intent.id) : undefined [2]#1` | reachable (money): a snipe fails inside the lock before its intent row exists. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, the head read before its intent row fails |
| 103 | `settleSnipeAfterError#o.err instanceof Error ? o.err.message : String(o.err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 38 | `signedAttempts#row ? ownIntentHashes(row).length : 0#1` | proposed unreachable: the intent row is gone only if someone deletes it by hand |

### src/execution/snipeV2.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 259 | `recordAndArmSnipeV2#mayBeMissing(realHash) ?? 'mev_bundle'#1` | proposed unreachable: every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) (approved in Phase 27) |

### src/execution/snipeV3.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 323 | `recordAndArmSnipeV3#mayBeMissing(realHash) ?? 'mev_bundle'#1` | proposed unreachable: every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) (approved in Phase 27) |

### src/execution/submitBuy.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 92 | `takeoverAppendFailed#if (once.sent)#0` | reachable (money): the database refuses two takeover records of the same buy. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, the database refuses both records |
| 153 | `submitBuyTx#if (!recheck.allowed)#0` | reachable (money): the exposure cap is reached by another buy while this one waits for the wallet lock. **Covered (28-52):** `modules/buy/snipeInLock.test.ts`, another buy took the last open-position slot |
| 97 | `takeoverAppendFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 220 | `submitBuyTx#e instanceof Error ? e.message : String(e)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 32 | `capBuyGasLimit#if (tx.gasLimit === undefined \|\| tx.gasLimit === null)#0` | proposed unreachable: the wallet's populateTransaction always fills the gas limit (snipeV2.ts:183, snipeV3.ts:197) |

## exit (`src/exit/`): 162 uncovered arms

### src/exit/attemptRecord.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 56 | `closeRecordedSale#(await ctx.httpProvider.getTransaction(hash))?.nonce ?? row.nonce ?? 0#1` | reachable (money): restart: a full sell landed, but the node does not return its transaction. **Covered (28-52):** `modules/exit/recordedSaleFinality.test.ts`, the node no longer returns the sale's transaction |
| 63 | `onFinality#if (outcome.kind === 'relanded')#0` | reachable (money): a full sell recorded at the restart lands again in another block after a reorg. **Covered (28-52):** `modules/exit/recordedSaleFinality.test.ts`, reorged out and mined again in a later block |
| 75 | `onFinality#if (nowHeld <= (await dustThresholdFor(ctx, tokenAddress, ref)))#1` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 84 | `onFinality#outcome.kind === 'final' ? 'held-at-depth' : 'reorged-out'#1` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 86 | `` onFinality#removable ? `The sell can no longer land: ${removedRowText(removable)}` : ''#0 `` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 88 | `onFinality#if (removable && outcome.kind !== 'final')#0` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 88 | `onFinality#removable && outcome.kind !== 'final'#0` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 88 | `onFinality#removable && outcome.kind !== 'final'#1` | reachable (money): a full sell recorded at the restart is reorged out and the wallet holds the token again. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, row-removed-while-it-can-land (knownBug) |
| 84 | `onFinality#outcome.kind === 'final' ? 'held-at-depth' : 'reorged-out'#0` | reachable (money): a full sell recorded at the restart is final, but the wallet still holds the token. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, final-sale-called-removed (knownBug) |
| 88 | `onFinality#if (removable && outcome.kind !== 'final')#1` | reachable (money): a full sell recorded at the restart is final, but the wallet still holds the token. **Covered (28-52):** `triage/AUD-EXIT-055.test.ts`, final-sale-called-removed (knownBug) |
| 76 | `onFinality#if (outcome.kind === 'final')#1` | reachable (money): a full sell recorded at the restart is reorged out, but the wallet holds nothing. **Covered (28-52):** `modules/exit/recordedSaleFinality.test.ts`, the node no longer returns the sale's transaction |
| 19 | `attemptTargets#row.tier_target ? JSON.parse(row.tier_target) : []#1` | proposed unreachable: a partial attempt always stores its targets as a JSON list (src/exit/partialSell.steps.sell.ts:183) |
| 20 | `attemptTargets#Array.isArray(v) ? v.map((x) => String(x)) : []#1` | proposed unreachable: a partial attempt always stores its targets as a JSON list (src/exit/partialSell.steps.sell.ts:183) |
| 56 | `closeRecordedSale#(await ctx.httpProvider.getTransaction(hash))?.nonce ?? row.nonce ?? 0#2` | proposed unreachable: an exit attempt that landed always has a nonce (src/exit/attemptRecorder.ts:204-220) |
| 86 | `` onFinality#removable ? `The sell can no longer land: ${removedRowText(removable)}` : ''#1 `` | proposed unreachable: the row is the sell row this same recovery just wrote (src/exit/attemptRecord.ts), so it can be removed |

### src/exit/attemptRecorder.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 157 | `ExitAttemptRecorder.unresolved#if (this.id === null)#0` | reachable (money): the exit attempt row cannot be written (database locked) and the protective sell goes on. **not reached (28-52):** both callers test `r.id !== null` first (src/exit/fullSell.ts:378, src/exit/partialSell.ts:107) |
| 162 | `ExitAttemptRecorder.resolve#if (this.id === null)#0` | reachable (money): the exit attempt row cannot be written (database locked) and the protective sell goes on. **Covered (28-52):** `modules/exit/exitAttemptRecord.test.ts`, a routine fallback sell that has no attempt row |
| 165 | `ExitAttemptRecorder.resolve#if (done)#1` | reachable (money): an exit attempt that is already resolved gets a second outcome. **Covered (28-52):** `modules/exit/exitAttemptRecord.test.ts`, the boot's attempt pass meets a running exit |
| 247 | `ExitAttemptRecorder.record#if (this.opts.failClosed && a.cancel !== true && a.takeover === undefined)#0` | reachable (money): the database refuses a partial sell's record: nothing is sent. **Covered (28-52):** `modules/exit/exitAttemptRecord.test.ts`, a take-profit partial sell is signed but not sent |
| 248 | `ExitAttemptRecorder.record#a.cancel === true ? 'the nonce cancel' : 'the sell'#0` | reachable (money): the database refuses the record of a takeover of this exit's nonce. **Covered (28-52):** `modules/exit/exitAttemptRecord.test.ts`, a bloXroute nonce cancel is sent anyway |
| 265 | `ExitAttemptRecorder.record#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |

### src/exit/attempts.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 67 | `forgetExitAttemptState#if (key.startsWith(prefix))#1` | reachable: two unresolved exit attempts at the restart, one resolves. **Covered (28-52):** `characterization/decideExitAttempt.test.ts`, 28-52: two attempts open after the boot check |

### src/exit/attempts.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 137 | `tick#if (!row)#0` | reachable: a watched exit attempt is resolved by another path before the next check. **Covered (28-52):** `characterization/decideExitAttempt.test.ts`, 28-52: two attempts open after the boot check |
| 180 | `reconcileExitAttempts#if (!ctx)#0` | reachable: restart with an unresolved exit attempt of a chain that is now disabled. **Covered (28-52):** `characterization/decideExitAttempt.test.ts`, 28-52: an unresolved attempt of a chain that is not enabled |
| 60 | `decideExitAttempt#t.takeover?.by ?? null#1` | proposed unreachable: every takeover hash is stored with who took it (approved in Phase 27) |
| 74 | `decideExitAttempt#if (row.nonce === null)#0` | proposed unreachable: an exit attempt row always has a nonce (approved in Phase 27) |
| 115 | `decideExitAttempt#if (last === undefined)#0` | proposed unreachable: each own nonce either returned or added its outcome in the loop above (attempts.ts:82-110) |
| 128 | `watchExitAttempt#if (watchedExitAttempts.has(id))#0` | proposed unreachable: each attempt is handed to the watcher once: at the boot or at the end of its own exit (attempts.ts:193, fullSell.ts:378, partialSell.ts:107) |

### src/exit/config.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 50 | `trailingMaxChecked#if (problem !== null)#0` | proposed unreachable: the boot's settings check refuses the same pair first (src/config/schema/rules.ts:97) |

### src/exit/exitBudget.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 93 | `attachTicket#if (ticket === null)#1` | proposed unreachable: each budget belongs to one sell, which attaches its ticket once (src/api/emergencyJob.ts:215, fullSell.ts:94) |

### src/exit/fullSell.steps.approval.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 63 | `privateSellMinOut#if (run.routineFloor === null)#0` | proposed unreachable: a routine sell takes its floor before it is built, or ends (fullSell.ts:341) (approved in Phase 27) |

### src/exit/fullSell.steps.fallback.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 60 | `guardOrFallback#guard ?? { recon: null, held: await readContract(ctx, { address: tokenAddress, abi: ERC20_ABI, fn: 'balanceOf', args: [ctx.wallet.address], runner: ctx.wallet, role: 'held', }), }#1` | proposed unreachable: the no-double-sell guard answer is set for every private sell that did not land (approved in Phase 27) |
| 90 | `guardOrFallback#recon.hash ?? priv.lastSignedHash ?? null#1` | proposed unreachable: an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) (approved in Phase 27) |
| 90 | `guardOrFallback#recon.hash ?? priv.lastSignedHash ?? null#2` | proposed unreachable: an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) (approved in Phase 27) |

### src/exit/fullSell.steps.private.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 130 | `sellPrivately#missed.lastTargetPlannedAt ?? Date.now()#1` | proposed unreachable: the last target block and its planned time are always set together (approved in Phase 27) |

### src/exit/fullSell.steps.record.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 126 | `recordSell#writeErr instanceof Error ? writeErr.message : String(writeErr)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 117 | `recordSell#if (ins?.lastInsertRowid !== undefined)#1` | proposed unreachable: better-sqlite3 always returns lastInsertRowid for an insert (approved in Phase 27) |
| 135 | `recordSell#sellRowid === undefined ? null : Number(sellRowid)#0` | proposed unreachable: better-sqlite3 always returns lastInsertRowid for an insert (approved in Phase 27) |

### src/exit/fullSell.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 271 | `exitAfterError#e instanceof Error ? e.message : String(e)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 287 | `exitAfterError#e instanceof Error ? e.message : String(e) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 147 | `finishClose#if (ref.kind === 'trade')#1` | proposed unreachable: only a trade position sets closePending; an intent position closes at once (fullSell.steps.record.ts:159) (approved in Phase 27) |
| 403 | `sellFinalityHandler#run.sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC#1` | proposed unreachable: the sell deadline is always set before the finality handler can run (approved in Phase 27) |
| 442 | `sellFinalityHandler#if (!later)#0` | proposed unreachable: the sell row is gone only if someone deletes it by hand (approved in Phase 27) |

### src/exit/fullSell.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 105 | `executeFullSell#if (budget.startedAt !== null)#0` | reachable (money): an Emergency Sell whose private sell misses and whose public fallback needs an approval. **Covered (28-52):** `modules/exit/fullSellEntry.test.ts`, the private sell misses and tokens arrived meanwhile |
| 130 | `executeFullSell#if (upgraded !== null)#1` | reachable (money): a second anti-rug exit arrives while an anti-rug exit of the token runs. **Covered (28-52):** `modules/exit/fullSellEntry.test.ts`, is refused, not queued |
| 231 | `antiRugHandoffBody#if (lockOpts.signal?.aborted)#0` | reachable (money): an anti-rug dispatch times out just as the running exit hands the sell lock over. **not reached (28-52):** the release checks the same signal (src/infra/concurrency/exitManager.ts:119) in the step that queues the handoff, and an abort comes only from a timer, which cannot run in between |
| 136 | `executeFullSell#if (report)#0` | proposed unreachable: only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |
| 136 | `executeFullSell#done ? null : 'the in-flight exit it upgraded left the position held'#0` | proposed unreachable: only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |
| 136 | `executeFullSell#done ? null : 'the in-flight exit it upgraded left the position held'#1` | proposed unreachable: only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |
| 140 | `executeFullSell#sellLockHolder(ctx.chain.name, tokenAddress) ?? 'another'#1` | proposed unreachable: the sell lock was found held in the same step, so it has a holder (fullSell.ts:113-140) |
| 159 | `executeFullSell#if (report) [3]#0` | proposed unreachable: the exit worker passes a monitor and no report, the dashboard a report and no monitor (worker.ts:130, controls.steps.ts:123, emergencyJob.ts:220) |
| 173 | `executeFullSell#if (report) [4]#0` | proposed unreachable: only dashboard sells pass a report, and they skip the routine pause (fullSell.ts:171) |
| 178 | `executeFullSell#if (report && report.sold === null)#0` | proposed unreachable: every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |
| 178 | `executeFullSell#report.reason ?? 'not sold (see the log)'#0` | proposed unreachable: every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |
| 178 | `executeFullSell#report.reason ?? 'not sold (see the log)'#1` | proposed unreachable: every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |
| 332 | `fullSellLocked#asUnknown(dex.dexType) === 'v3' ? ', no fee tier' : ''#1` | proposed unreachable: a DEX is V2 or V3 (type DexConfig); the V3 without a fee tier is covered (approved in Phase 27) |

### src/exit/monitor.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 113 | `startExitMonitor#tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals)#0` | reachable (money): decimals() fails when the exit monitor starts. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when the monitor of a fresh buy starts |
| 144 | `startExitMonitor#tokenDecimals !== null ? { tokenDecimals } : {}#1` | reachable (money): decimals() fails when the exit monitor starts. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when the monitor of a fresh buy starts |
| 250 | `resumeExitMonitor#tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals)#0` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 251 | `resumeExitMonitor#usableBaseline(entryQuote) ? entryQuote : null#1` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 252 | `resumeExitMonitor#if (entryPrice === null)#0` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 274 | `resumeExitMonitor#tokenDecimals !== null ? { tokenDecimals } : {}#1` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 276 | `resumeExitMonitor#if (entryPrice !== null)#1` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 280 | `resumeExitMonitor#entryPrice === null ? null : entryPrice.toFixed(0)#0` | reachable (money): decimals() or the price quote fails when a position without a saved state resumes. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, decimals() fails when a position with no saved exit state resumes |
| 213 | `resumeExitMonitor#state.highWaterMark === null ? null : state.highWaterMark.toFixed(0)#0` | reachable (money): a position held only in memory and without a price yet has its poll re-armed. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, a position held in memory under its buy intent, never priced |
| 265 | `resumeExitMonitor#ref.kind === 'intent' ? { ref } : {}#0` | reachable (money): the trades row of a position held in memory is written while its exit runs, and the exit then fails. **Covered (28-52):** `triage/AUD-EXIT-057.test.ts`, second-poll-and-lost-count (knownBug) |
| 277 | `resumeExitMonitor#if (ref.kind === 'trade')#1` | reachable (money): the trades row of a position held in memory is written while its exit runs, and the exit then fails. **Covered (28-52):** `triage/AUD-EXIT-057.test.ts`, second-poll-and-lost-count (knownBug) |

### src/exit/nonClosing.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 181 | `handleNonClosingExit#if (pos)#1` | reachable (money): the trades row of a position held in memory is written while its exit runs, and the exit then fails. **Covered (28-52):** `triage/AUD-EXIT-057.test.ts`, second-poll-and-lost-count (knownBug) |
| 77 | `nonClosingAlertText#switch (why)#10` | reachable (money): an Emergency Sell signs its approval and then gets no sell quote. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, Emergency Sell All signs its approval and then gets no sell quote |
| 179 | `handleNonClosingExit#if (ref.kind === 'intent')#0` | reachable (money): the exit of a position held only in memory fails. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, a position held in memory under its buy intent, never priced |
| 181 | `handleNonClosingExit#if (pos)#0` | reachable (money): the exit of a position held only in memory fails. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, a position held in memory under its buy intent, never priced |
| 186 | `handleNonClosingExit#row?.exit_failure_count ?? 0#1` | reachable (money): the exit of a position without a saved exit state fails. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, the failed exit of a position with no saved exit state |
| 280 | `routinePausedSkip#if (held >= 0n && held <= (await dustThresholdFor(ctx, tokenAddress, ref)))#0` | reachable (money): a paused position turns out to be empty at the next routine exit. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, its next routine exit finds the wallet empty |
| 309 | `rearmPollIfHeld#if (held <= (await dustThresholdFor(ctx, tokenAddress, ref)))#0` | reachable (money): the balance is gone when a poll would be re-armed. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, stays off when the wallet no longer holds the token |
| 316 | `rearmPollIfHeld#if (hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(ref))) [2]#0` | reachable (money): another path re-arms the poll while the balance is read. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, is armed once when the resume arms it |
| 339 | `rearmPollOrAlert#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 77 | `nonClosingAlertText#switch (why)#5` | proposed unreachable: this outcome never counts as a failure, and only counted ones get this text (fullSell.steps.record.ts:227) |
| 77 | `nonClosingAlertText#switch (why)#7` | proposed unreachable: this outcome never counts as a failure, and only counted ones get this text (fullSell.steps.ts:226) |

### src/exit/partialSell.steps.record.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 80 | `recordPartial#writeErr instanceof Error ? writeErr.message : String(writeErr)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 71 | `recordPartial#if (ins?.lastInsertRowid !== undefined)#0` | proposed unreachable: better-sqlite3 always returns lastInsertRowid for an insert (approved in Phase 27) |
| 71 | `recordPartial#if (ins?.lastInsertRowid !== undefined)#1` | proposed unreachable: better-sqlite3 always returns lastInsertRowid for an insert (approved in Phase 27) |
| 37 | `recordPartial#if (txHash)#1` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 46 | `recordPartial#txHash \|\| null#1` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 68 | `recordPartial#if (txHash) [2]#1` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 91 | `recordPartial#txHash ? recordLandedExitSell(pRec.id, partialRow, () => { if (!monitorClosed(state)) persistMonitorState({ ...state, completedTierIndices: marked }); }) : { rowId: Number(insertTrade.run(partialRow).lastInsertRowid) }#1` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 98 | `recordPartial#if (!txHash)#0` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 154 | `closeAfterPartial#if (txHash)#1` | proposed unreachable: a private send returns a hash or throws, so a partial sell always has one here (approved in Phase 27) |
| 93 | `recordPartial#if (!monitorClosed(state))#1` | proposed unreachable: nothing can close the monitor while the partial sell holds the sell lock (approved in Phase 27) |
| 159 | `closeAfterPartial#tier ? sum + tier.percent : sum#1` | proposed unreachable: completed tier numbers always name configured tiers (approved in Phase 27) |

### src/exit/partialSell.steps.sell.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 24 | `partialSellAllowed#if (monitorClosed(state))#0` | proposed unreachable: the poll checks for a closed monitor in the same step before it (approved in Phase 27) |
| 109 | `floorAndApprove#if (dex.dexType === 'v2')#1` | proposed unreachable: a DEX is V2 or V3 (type DexConfig), and V3 without a fee tier is refused earlier (approved in Phase 27) |
| 199 | `submitPartial#if (takeover !== null)#0` | proposed unreachable: a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line (approved in Phase 27) |
| 203 | `submitPartial#takeover !== null ? 'antirug-sell' : 'sell'#0` | proposed unreachable: a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line (approved in Phase 27) |
| 204 | `submitPartial#takeover !== null ? { takeover: takeoverInput(takeover, tokenAddress) } : {}#0` | proposed unreachable: a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line (approved in Phase 27) |

### src/exit/partialSell.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 166 | `repairPartialAfterReorg#run.partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC#1` | proposed unreachable: the partial sell's deadline is always set before a reorg repair can run (approved in Phase 27) |
| 184 | `repairPartialAfterReorg#if (r)#1` | proposed unreachable: ethers' 250 ms request cache returns the receipt that was just read (approved in Phase 27) |
| 191 | `repairPartialAfterReorg#r?.blockNumber ?? null#1` | proposed unreachable: ethers' 250 ms request cache returns the receipt that was just read (approved in Phase 27) |
| 199 | `repairPartialAfterReorg#if (!row)#0` | proposed unreachable: the partial sell's row is gone only if someone deletes it by hand (approved in Phase 27) |
| 201 | `repairPartialAfterReorg#if (run.partialRec?.id != null)#1` | proposed unreachable: the attempt row is always written before the first send (approved in Phase 27) |

### src/exit/partialSell.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 96 | `executePartialSell#if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec.owns(h)))#0` | proposed unreachable: this takeover error is thrown only by approvals, which end before the partial attempt exists (approved in Phase 27) |
| 96 | `executePartialSell#partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec.owns(h))#1` | proposed unreachable: this takeover error is thrown only by approvals, which end before the partial attempt exists (approved in Phase 27) |

### src/exit/pollStrategy.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 124 | `formatExitReason#switch (reason)#3` | proposed unreachable: the three callers pass only the three reasons above it (pollStrategy.steps.ts:29, 66, 90) |

### src/exit/pollStrategy.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 58 | `rebaselineLegacyState#if (ref.kind === 'trade')#1` | proposed unreachable: old states come only from the database, which holds trade positions only (monitor.ts:219-223) |
| 172 | `pollExitStrategy#if (monitorClosed(state))#0` | proposed unreachable: every close stops the poll in the same step (approved in Phase 27) |
| 174 | `pollExitStrategy#if (state.probeAmountRaw === undefined)#0` | proposed unreachable: every monitor gets a probe amount before its first poll (approved in Phase 27) |
| 176 | `pollExitStrategy#state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount)#1` | proposed unreachable: every monitor gets a probe amount before its first poll (approved in Phase 27) |
| 212 | `pollExitStrategy#if (decimals !== null)#1` | proposed unreachable: a price exists only when the decimals are known (approved in Phase 27) |

### src/exit/positionMemory.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 47 | `computeDustThreshold#scaled > 1n ? scaled : 1n#1` | reachable (money): a held token with 4 or fewer decimals. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, a held balance under 1000 raw units of a 4-decimal token |
| 207 | `landedSaleEndsFailures#if (routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress)))#0` | reachable (money): the operator sells a paused position and part of it is left. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, the operator sells it and half of it is left |
| 255 | `` privateMissAlert#missed.cause === 'budget' ? `its attempt budget ran out after ${n} attempt(s), below the priority-fee ceiling` : missed.cause === 'ceiling' ? `its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after ${n} attempt(s)` : `its bid stopped at what the wallet can afford after ${n} attempt(s)`#1 `` | reachable (money): a private sell misses at the tip ceiling, and another at what the wallet can afford. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, at the tip ceiling; at what the wallet can afford |
| 257 | `` privateMissAlert#missed.cause === 'ceiling' ? `its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after ${n} attempt(s)` : `its bid stopped at what the wallet can afford after ${n} attempt(s)`#0 `` | reachable (money): a private sell misses at the tip ceiling, and another at what the wallet can afford. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, at the tip ceiling; at what the wallet can afford |
| 257 | `` privateMissAlert#missed.cause === 'ceiling' ? `its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after ${n} attempt(s)` : `its bid stopped at what the wallet can afford after ${n} attempt(s)`#1 `` | reachable (money): a private sell misses at the tip ceiling, and another at what the wallet can afford. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, at the tip ceiling; at what the wallet can afford |
| 331 | `rebindExitPosition#if (!state)#0` | reachable (money): a landed buy armed in memory whose exit monitor could not start, then its row is written. **not reached (28-52):** same as src/execution/intentArm.ts:284: a rebind runs only for an intent whose monitor was started (src/exit/monitor.ts:87-182) |
| 340 | `rebindExitPosition#if (decimals !== undefined)#0` | reachable (money): a position held in memory whose decimals were read moves to its trades row. **Covered (28-52):** `modules/exit/nonClosingExit.test.ts`, a position held in memory under its buy intent, never priced |
| 86 | `readPositionDecimals#if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)#0` | proposed unreachable: decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |
| 122 | `readProbeDecimals#if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)#0` | proposed unreachable: decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |
| 330 | `rebindExitPosition#if (from.kind === 'intent')#1` | proposed unreachable: the only caller moves an intent position (intentArm.ts:290) |

### src/exit/pricing.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 44 | `queryPrice#if (dex.dexType === 'v2')#1` | reachable (money): a V3 position without a fee tier is priced. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, a V3 position whose row has no fee tier |
| 69 | `amountOutOf#if (out === undefined)#0` | reachable (money): the router answers a one-element quote. **not reached (28-52):** ethers throws `out of result range` for an index past the end (node_modules/ethers/lib.esm/abi/coders/abstract-coder.js:112-114) before this check |
| 79 | `probeAmountFor#p > 0n ? p : 1n#1` | reachable (money): a held balance under 1000 raw units. **Covered (28-52):** `modules/exit/exitMonitorGaps.test.ts`, a held balance under 1000 raw units of a 4-decimal token |
| 97 | `probePricePerToken#if (probeAmountRaw <= 0n)#0` | proposed unreachable: every caller passes a probe of at least 1 (probeAmountFor, pricing.ts:77) |

### src/exit/publicFallbackV2.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 65 | `floorFor#if (e instanceof FloorRefused)#1` | proposed unreachable: the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) (approved in Phase 27) |
| 262 | `swapFallbackV2#if (!ctx.wallet.provider)#0` | proposed unreachable: every chain's wallet is built with its provider (src/chain/context.ts) (approved in Phase 27) |

### src/exit/publicFallbackV2.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 39 | `executePublicFallbackSell#onSent: () => void = () => undefined#0` | proposed unreachable: the only caller always passes this function (fullSell.steps.fallback.ts) (approved in Phase 27) |

### src/exit/publicFallbackV3.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 64 | `floorFor#if (e instanceof FloorRefused)#1` | proposed unreachable: the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) (approved in Phase 27) |
| 222 | `swapFallbackV3#if (!ctx.wallet.provider)#0` | proposed unreachable: every chain's wallet is built with its provider (src/chain/context.ts) (approved in Phase 27) |

### src/exit/reorg.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 28 | `reorgedSellState#if (outcome.kind === 'reorged-out' && outcome.nonceConsumedByOther)#0` | reachable (money): a landed sell is reorged out and its nonce is used by another transaction. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, used before the depth; used after the depth, inside the swap deadline |
| 30 | `reorgedSellState#if (nonce > info.submittedNonce)#0` | reachable (money): a landed sell is reorged out and its nonce is used by another transaction. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, used before the depth; used after the depth, inside the swap deadline |
| 49 | `settleReorgedSell#if (Date.now() >= end)#0` | reachable (money): a reorged-out sell can still land until the watch time is over. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, its last target block never comes |
| 114 | `restoreHeldAfterReorg#row.pool_type === 'v3' ? row.fee_tier : null#0` | reachable (money): a V3 sell is reorged out and the position is restored. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a V3 position is monitored again in its own fee tier's pool |
| 119 | `restoreHeldAfterReorg#if (!dex)#0` | reachable (money): a sell is reorged out after its DEX left the configuration. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a position whose DEX is no longer configured |
| 133 | `restoreHeldAfterReorg#if (getExitState.get(tradeId))#1` | reachable (money): a sell is reorged out for a position without a saved exit state and without a baseline. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a position with no saved exit state and no LP baseline |
| 154 | `restoreHeldAfterReorg#if (lp?.pair_or_pool_address)#1` | reachable (money): a sell is reorged out for a position without a saved exit state and without a baseline. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a position with no saved exit state and no LP baseline |
| 134 | `restoreHeldAfterReorg#if (!hasExitMonitorTimer(ctx.chain.name, tokenAddress, positionKey(tradeRef(tradeId))))#1` | reachable (money): a sell is reorged out while the position's poll already runs again. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a sale that left tokens |
| 160 | `restoreHeldAfterReorg#typeof code === 'string' && code !== '' ? code : err instanceof Error ? err.message : String(err)#1` | reachable (money): a sell is reorged out and the anti-rug registration fails. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, a position with no saved exit state and no LP baseline |
| 160 | `restoreHeldAfterReorg#err instanceof Error ? err.message : String(err)#0` | reachable (money): a sell is reorged out and the anti-rug registration fails. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, the database closes (a shutdown) |
| 189 | `restoreHeldOrAlert#if (ref.kind === 'trade')#1` | reachable (money): a sell of a position held only in memory is reorged out, with and without a removed row. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, with its sale row; without one |
| 199 | `restoreHeldOrAlert#alertNote ? ' ' + alertNote : ''#0` | reachable (money): a sell of a position held only in memory is reorged out, with and without a removed row. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, with its sale row; without one |
| 199 | `restoreHeldOrAlert#alertNote ? ' ' + alertNote : ''#1` | reachable (money): a sell of a position held only in memory is reorged out, with and without a removed row. **Covered (28-52):** `modules/exit/reorgedSell.test.ts`, with its sale row; without one |
| 160 | `restoreHeldAfterReorg#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 63 | `sellRowForRemoval#if (!row)#0` | proposed unreachable: the sell row is gone only if someone deletes it by hand |
| 64 | `sellRowForRemoval#if (row.action !== 'sell' && row.action !== 'partial_sell')#0` | proposed unreachable: the callers pass the id of the sell row their own exit wrote |
| 65 | `sellRowForRemoval#if (getExitState.get(rowId) \|\| getLpBaseline.get(rowId))#0` | proposed unreachable: exit_state and lp_baseline are keyed by buy rows, and the callers pass a sell row |
| 67 | `sellRowForRemoval#row ?? null#0` | proposed unreachable: runs only after one of the three refusals above, none of which can happen |
| 67 | `sellRowForRemoval#row ?? null#1` | proposed unreachable: runs only after one of the three refusals above, none of which can happen |
| 87 | `deleteRemovedSellRow#if (res.changes !== 1)#0` | proposed unreachable: the row was read by the same repair, and only a person deletes such a row |
| 108 | `restoreHeldAfterReorg#if (!row)#0` | proposed unreachable: the buy row is gone only if someone deletes it by hand |
| 115 | `restoreHeldAfterReorg#row.pool_type ?? 'v2'#1` | proposed unreachable: trades.pool_type has the default 'v2' and is always written (src/infra/db/dbSchema.steps.ts:76) |

### src/exit/sellFloor.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 124 | `routineSellFloor#if (e instanceof FloorRefused)#1` | proposed unreachable: the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) |

### src/exit/sellTx.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 249 | `settleExitSend#switch (outcome.kind)#2` | reachable (money): the nonce of a public exit transaction is used by another transaction, found and not found. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, the other transaction is found on chain |
| 273 | `settleExitSend#outcome.hash ?? 'a transaction the bot could not find'#0` | reachable (money): the nonce of a public exit transaction is used by another transaction, found and not found. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, the other transaction is found on chain |
| 273 | `settleExitSend#outcome.hash ?? 'a transaction the bot could not find'#1` | reachable (money): the nonce of a public exit transaction is used by another transaction, found and not found. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, the other transaction is further back than the settle reads |
| 253 | `settleExitSend#o.what === 'sell' ? 'exit.fallback.public.reverted' : 'exit.approval.reverted'#1` | reachable (money): an exit's public approval mines but reverts. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, is logged as a reverted approval |
| 327 | `sendDueTakeover#if (await ctx.httpProvider.getTransactionReceipt(h))#1` | reachable (money): an upgraded exit's nonce is used by a foreign transaction. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, another transaction of the wallet uses the approval's nonce |
| 329 | `sendDueTakeover#if (mined === null)#0` | reachable (money): an upgraded exit's nonce is used by a foreign transaction. **Covered (28-52):** `modules/exit/publicExitSettle.test.ts`, another transaction of the wallet uses the approval's nonce |
| 140 | `sendAsTakeover#if (t === null)#0` | proposed unreachable: both callers ask only when a lent nonce exists (publicFallbackV2.steps.ts:125, publicFallbackV3.steps.ts:119) |
| 249 | `settleExitSend#switch (outcome.kind)#5` | proposed unreachable: this settle is given no earlier hashes, the only way to lose such a race (sellTx.ts:281) |

### src/exit/worker.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 189 | `ExitWorker.enqueue#if (prev === undefined \|\| !(prev.rank > rank))#0` | reachable (money): an exit is queued behind one of the same or higher rank. **Covered (28-52):** `modules/exit/exitWorker.test.ts`, an exit queued behind waiting exits of the same or a higher rank |
| 210 | `ExitWorker.drain#if (this.running)#0` | reachable (money): an exit is queued while the worker runs another. **not reached (28-52):** enqueue calls drain only when it is not running (src/exit/worker.ts:195-198), and drain clears `running` before it starts itself again |
| 89 | `reasonRank#switch (reason)#4` | proposed unreachable: every exit reason has its own case (type ExitReason) |
| 215 | `ExitWorker.drain#if (next === undefined)#0` | proposed unreachable: the loop condition just found the queue not empty (worker.ts:213) |
| 266 | `ExitWorker.drain#if (this.queue.length > 0)#0` | proposed unreachable: the loop ends only on an empty queue, and nothing waits before this line (worker.ts:213-262) |

## anti-rug (`src/anti-rug/`): 235 uncovered arms

### src/anti-rug/backfill.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 33 | `advanceCheckpointFromLive#if (cp.running)#0` | reachable: a heartbeat arrives while a backfill runs. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, a heartbeat while a backfill still reads |
| 38 | `advanceCheckpointFromLive#err instanceof Error ? err.message : String(err)#0` | reachable: the database is locked when a backfill stores its checkpoint (after a heartbeat, a coverage proof, an uncovered chain and a reconnect). **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, on the retry of a failed read, and on the read that proves a new subscription |
| 73 | `advanceCheckpointFromLive#err instanceof Error ? err.message : String(err) [2]#0` | reachable: the database is locked when a backfill stores its checkpoint (after a heartbeat, a coverage proof, an uncovered chain and a reconnect). **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, on the retry of a failed read, and on the read that proves a new subscription |
| 120 | `onRugLogsUncovered#err instanceof Error ? err.message : String(err)#0` | reachable: the database is locked when a backfill stores its checkpoint (after a heartbeat, a coverage proof, an uncovered chain and a reconnect). **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, while the node refuses the rug-log subscription |
| 62 | `advanceCheckpointFromLive#if (cp.proof.mustReach === null)#1` | reachable (money): a second heartbeat while the coverage proof of a new subscription is still owed. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, a new subscription is not proven by a read whose head is behind |
| 84 | `advanceCheckpointFromLive#if (stored === null)#0` | reachable (money): the first head read of a chain fails, then a heartbeat arrives with no stored checkpoint. **not reached (28-53):** a heartbeat gets here only once no gap is open (backfill.ts:34-45), and a gap closes only after a backfill stored a checkpoint (backfill.ts:219, 229, 256, 264 and 286, each before its done()) |
| 96 | `rugLogsCovered#if (!owner \|\| !provider \|\| owner.reconnecting \|\| !owner.isUp())#0` | reachable (money): the socket drops between a heartbeat and its coverage check. **not reached (28-53):** a heartbeat reaches anti-rug in the same step as the owner's timer (src/infra/providers/wsHealth.ts:73-81), and that timer is stopped in the step in which the owner goes down (wsOwner.ts:351-357 and 282-292) |
| 98 | `rugLogsCovered#if (rugSocket(provider)?.destroyed ?? true)#0` | reachable (money): the socket drops between a heartbeat and its coverage check. **not reached (28-53):** only the owner destroys its provider, after it stopped the heartbeat timer (src/infra/providers/wsOwner.ts #onDown, #startAttempt and destroy) |
| 125 | `onRugLogsUncovered#if (!owner \|\| state.resubscribing)#0` | reachable (money): a heartbeat arrives while a re-subscription is still unanswered. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, and still waits its turn at the next heartbeat |
| 130 | `onRugLogsUncovered#if (owner.reconnecting \|\| !provider \|\| owner.destroyed)#0` | reachable (money): the WebSocket starts reconnecting while a re-subscription waits its turn. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, and the socket drops before its turn |
| 165 | `backfillSinceLastSeen#if (cp.running)#0` | reachable (money): two positions register at once and both ask for a backfill. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, two positions registered at the same time |
| 190 | `runBackfill#stored !== null && resumeFrom !== null && resumeFrom < stored ? resumeFrom : stored#0` | reachable (money): restart where a recovered buy moved the checkpoint before the resume reads it. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, a restart: a recovered buy's read is still running |
| 197 | `done#if (cp.resumeFrom === resumeFrom)#1` | reachable (money): the restart resume asks for its older start while a backfill runs. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, a restart: a recovered buy's read is still running |
| 211 | `runBackfill#lastSeen === null ? null : lastSeen + 1#0` | reachable (money): the first head read of a chain fails with no stored checkpoint. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, its first two head reads fail, then one succeeds (the module called directly: AUD-ANTIRUG-024 stores a row first on the bot's own path) |
| 315 | `` backfillFailed#fromBlock !== null ? ` from ${fromBlock}` : ''#1 `` | reachable (money): the first head read of a chain fails with no stored checkpoint. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, its first two head reads fail, then one succeeds (the module called directly: AUD-ANTIRUG-024 stores a row first on the bot's own path) |
| 216 | `runBackfill#if (lastSeen === null)#0` | reachable (money): the first backfill of a chain with no stored checkpoint. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, its first two head reads fail, then one succeeds (the module called directly: AUD-ANTIRUG-024 stores a row first on the bot's own path) |
| 311 | `backfillFailed#if (cp.alertedFailure)#0` | reachable (money): a backfill fails twice in a row. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, its first two head reads fail, then one succeeds (the module called directly: AUD-ANTIRUG-024 stores a row first on the bot's own path) |
| 95 | `rugLogsCovered#owner?.current ?? null#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 184 | `gapClosed#ctx.wsOwner?.reconnecting ?? false#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 98 | `rugLogsCovered#rugSocket(provider)?.destroyed ?? true#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 38 | `advanceCheckpointFromLive#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 73 | `advanceCheckpointFromLive#err instanceof Error ? err.message : String(err) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 120 | `onRugLogsUncovered#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 135 | `onRugLogsUncovered#err instanceof Error ? err.message : String(err) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 308 | `backfillFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 135 | `onRugLogsUncovered#err instanceof Error ? err.message : String(err) [2]#0` | proposed unreachable: the re-subscription catches every node error itself (subscription.ts:156-171, 206-209) |
| 229 | `runBackfill#stored ?? lastSeen#1` | proposed unreachable: the start block comes from the stored checkpoint, so that checkpoint exists here (backfill.ts:190) |
| 286 | `runBackfill#stored ?? lastSeen [2]#1` | proposed unreachable: the start block comes from the stored checkpoint, so that checkpoint exists here (backfill.ts:190) |

### src/anti-rug/chainState.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 161 | `antiRugHealth#if (!state.httpPolling)#0` | reachable: the dashboard asks for the health of a poll-only chain after its poller stopped. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while a poll waits for |
| 166 | `antiRugHealth#if (state.healthState === 'reconnecting')#0` | reachable: the dashboard asks for the health while the WebSocket reconnects. **Covered (28-53):** `modules/anti-rug/healthStates.test.ts`, reads reconnecting while the WebSocket reconnects |
| 167 | `antiRugHealth#state.wsArmed ? 'disconnected' : 'starting'#0` | reachable: the dashboard asks for the health after 60 s without a WebSocket. **Covered (28-53):** `modules/anti-rug/healthStates.test.ts`, reads reconnecting while the WebSocket reconnects |
| 170 | `antiRugHealth#owner.reconnecting ? 'reconnecting' : 'starting'#1` | reachable: the dashboard asks for the health before the first socket opened. **Covered (28-53):** `modules/anti-rug/healthStates.test.ts`, reads starting before the first socket opened |
| 175 | `antiRugHealth#if (!addresses.every((a) => covered.has(a.toLowerCase())))#0` | reachable: the dashboard asks for the health between a registration and its new subscription. **Covered (28-53):** `modules/anti-rug/healthStates.test.ts`, reads unprotected between the registration |
| 179 | `antiRugHealth#if (!(await rugSubscriptionLive(provider, state)))#0` | reachable (money): the socket is destroyed under a live subscription and the dashboard asks for the health. **not reached (28-53):** only the owner destroys its provider, and it is reconnecting or holds no provider then (src/infra/providers/wsOwner.ts #startAttempt and destroy), so antiRugHealth has answered at chainState.ts:158-170 |
| 169 | `antiRugHealth#ctx.wsOwner ?? null#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 226 | `rugSocket#typeof sp.send === 'function' && typeof sp._register === 'function' && typeof sp._wrapLog === 'function' ? (sp as RugSocketProvider) : null#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 233 | `rugSubscriptionLive#if (sub.id !== null)#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 233 | `rugSubscriptionLive#rugSocket(provider)?.destroyed ?? false#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 235 | `rugSubscriptionLive#if (typeof counter !== 'function')#0` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 235 | `rugSubscriptionLive#if (typeof counter !== 'function')#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 158 | `antiRugHealth#if (!state)#0` | proposed unreachable: the state is created before the health reader is registered (detector.ts:375, httpPoll.ts:49) |
| 232 | `rugSubscriptionLive#if (!sub \|\| state.subscribedOn !== provider \|\| !state.activeFilter)#0` | proposed unreachable: the caller checked the same fields one step before (chainState.ts:173) |

### src/anti-rug/checkpoints.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 119 | `fullyEvaluatedThrough#if (p.position.chain === chainName)#1` | reachable (money): a V3 burn waits on one chain while the checkpoint of another moves. **Covered (28-53):** `modules/anti-rug/checkpointGaps.test.ts`, a V3 Burn waiting for its Collect holds its own chain's checkpoint |
| 123 | `fullyEvaluatedThrough#if (p.eventBlock !== undefined)#1` | proposed unreachable: an escape always starts from a log, which has a block number (evaluate.ts, confirmGate.ts:132) |

### src/anti-rug/circuitBreaker.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 145 | `hydrate#if (!recentTriggerEvents.has(row.chain))#1` | reachable: the stored trips cannot be read at first, a trigger is counted, then the read works. **Covered (28-53):** `modules/anti-rug/circuitBreakerGaps.test.ts`, the saved trips cannot be read at the start |
| 192 | `incrementCircuitBreaker#if (now - at >= windowMs)#0` | reachable: a counted rug event leaves the breaker's time window. **Covered (28-53):** `modules/anti-rug/circuitBreakerGaps.test.ts`, a counted rug event leaves the time window |
| 262 | `incrementCircuitBreaker#saved ? '' : ' (the trip could not be saved: a restart would clear it; reset it on the dashboard only after review)'#1` | reachable: the database is locked when the breaker trips. **Covered (28-53):** `modules/anti-rug/circuitBreakerGaps.test.ts`, the database refuses to save a trip |
| 296 | `restoreCircuitBreakers#if (!hydrate())#0` | reachable: the database is locked when the breaker state is restored at the start. **Covered (28-53):** `modules/anti-rug/circuitBreakerGaps.test.ts`, the saved trips cannot be read at the start |
| 137 | `hydrate#if (Array.isArray(parsed))#1` | proposed unreachable: only the bot writes this column, always a JSON list (circuitBreaker.ts, persistTrip) |
| 222 | `incrementCircuitBreaker#trippedAtMs.get(chain) ?? now#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 287 | `getCircuitBreakerTrip#trippedAtMs.get(chainName) ?? null#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 287 | `getCircuitBreakerTrip#recentTriggerEvents.get(chainName) ?? []#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 317 | `restoreCircuitBreakers#recentTriggerEvents.get(chain) ?? []#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 319 | `restoreCircuitBreakers#at ?? null#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 327 | `restoreCircuitBreakers#at ?? null [2]#1` | proposed unreachable: a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |
| 316 | `restoreCircuitBreakers#at === undefined \|\| !Number.isFinite(at) ? 'an unknown time' : new Date(at).toISOString()#0` | proposed unreachable: the stored trip time is always a number the bot wrote (circuitBreaker.ts, persistTrip) |

### src/anti-rug/detector.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 388 | `startChainAntiRugListener#if (owner.reconnecting && !state.inDisconnectWindow)#1` | reachable (money): a position registers while the WebSocket reconnects, after the disconnect was heard. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, a position registered while the WebSocket reconnects |
| 136 | `_resetRegistryForTesting#if (state.disconnectTimer)#0` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 136 | `_resetRegistryForTesting#if (state.disconnectTimer)#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 141 | `_resetRegistryForTesting#if (state.httpPollTimer)#0` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 141 | `_resetRegistryForTesting#if (state.httpPollTimer)#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 209 | `registerAntiRugPosition#memoryBaseline ? { ...memoryBaseline, tradeId: 0 } : null#1` | proposed unreachable: an intent position is registered only with a baseline in hand (intentArm.ts:278) |
| 374 | `startChainAntiRugListener#ctx.wsOwner ?? null#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 376 | `startChainAntiRugListener#if (owner)#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 422 | `startChainAntiRugListener#if (rawWs && typeof rawWs.on === 'function')#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests. **Covered (28-53)**, so it left the approved list: `modules/anti-rug/subscriptionGaps.test.ts`, never comes and the bot shuts its socket down while it waits |

### src/anti-rug/detectorLog.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 13 | `alertQuietly#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 13 | `alertQuietly#err instanceof Error ? err.message : String(err)#0` | proposed unreachable: the alert sender catches its own failures (src/infra/notifier.ts:121-203) |

### src/anti-rug/dispatch.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 73 | `dispatchEvent#if (!perChain)#0` | proposed unreachable: logs arrive only after a first registration, and the chain's map is never removed (detector.ts:247) |

### src/anti-rug/dryRunOutcomes.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 116 | `probePrice#err instanceof Error ? err.message : String(err)#0` | reachable: the dry-run price quote times out. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, whose price quote is not answered in time |
| 128 | `probeBasisOf#if (tradeId === null)#0` | reachable: dry-run detection for a position held in memory whose decimals could not be read. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position held in memory whose decimals could not be read |
| 130 | `probeBasisOf#if (!row \|\| row.probe_amount_raw === null \|\| row.probe_amount_raw === undefined \|\| row.token_decimals === null \|\| row.token_decimals === undefined)#1` | reachable: dry-run detection for a position whose exit monitor is not running, from its saved exit state. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position whose exit monitor is not running yet |
| 130 | `probeBasisOf#!row \|\| row.probe_amount_raw === null \|\| row.probe_amount_raw === undefined \|\| row.token_decimals === null \|\| row.token_decimals === undefined#1` | reachable: dry-run detection for a position whose exit monitor is not running, from its saved exit state. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position whose exit monitor is not running yet |
| 130 | `probeBasisOf#!row \|\| row.probe_amount_raw === null \|\| row.probe_amount_raw === undefined \|\| row.token_decimals === null \|\| row.token_decimals === undefined#2` | reachable: dry-run detection for a position whose exit monitor is not running, from its saved exit state. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position whose exit monitor is not running yet |
| 130 | `probeBasisOf#!row \|\| row.probe_amount_raw === null \|\| row.probe_amount_raw === undefined \|\| row.token_decimals === null \|\| row.token_decimals === undefined#3` | reachable: dry-run detection for a position whose exit monitor is not running, from its saved exit state. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position whose exit monitor is not running yet |
| 130 | `probeBasisOf#!row \|\| row.probe_amount_raw === null \|\| row.probe_amount_raw === undefined \|\| row.token_decimals === null \|\| row.token_decimals === undefined#4` | reachable: dry-run detection for a position whose exit monitor is not running, from its saved exit state. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position whose exit monitor is not running yet |
| 186 | `recordDryRunDetection#err instanceof Error ? err.message : String(err)#0` | reachable: the database is locked when a dry-run detection is recorded. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, the database refuses to record |
| 203 | `positionNow#facts.lastSellSec === null ? null : facts.lastSellSec * 1000#0` | reachable: a dry-run position was closed without a sell (its balance was 0). **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position that closed without a sell |
| 213 | `recordDryRunOutcomes#if (running)#0` | reachable: a dry-run outcome run starts while the last one still runs. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, is not written twice at once |
| 225 | `recordDryRunOutcomes#err instanceof Error ? err.message : String(err)#0` | reachable: the database is locked when a dry-run outcome is written. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, is not written twice at once |
| 251 | `recordOutcome#if (row.probe_amount_raw === null \|\| row.token_decimals === null)#0` | reachable: a dry-run detection was stored without a price basis. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a position held in memory whose decimals could not be read |
| 252 | `recordOutcome#if (!ctx \|\| !dex)#0` | reachable: the chain of a dry-run detection is disabled after a restart, before and after 24 hours. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a chain that is no longer enabled |
| 254 | `` recordOutcome#overdue ? unavailable(`chain ${row.chain} or DEX ${String(row.dex_name)} was not running for 24 hours after the detection`) : false#0 `` | reachable: the chain of a dry-run detection is disabled after a restart, before and after 24 hours. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a chain that is no longer enabled |
| 254 | `` recordOutcome#overdue ? unavailable(`chain ${row.chain} or DEX ${String(row.dex_name)} was not running for 24 hours after the detection`) : false#1 `` | reachable: the chain of a dry-run detection is disabled after a restart, before and after 24 hours. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a chain that is no longer enabled |
| 269 | `recordOutcome#if (!Number.isFinite(atDetection) \|\| atDetection <= 0)#0` | reachable: a dry-run detection was stored with a price of 0. **Covered (28-53):** `modules/anti-rug/dryRunGaps.test.ts`, of a detection recorded at a price of 0 |
| 116 | `probePrice#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 186 | `recordDryRunDetection#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 225 | `recordDryRunOutcomes#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 88 | `firedSignals#if (s.destination)#1` | proposed unreachable: an unsafe verdict always has a destination address (rules.ts:72-105) |
| 90 | `` firedSignals#s.allowlistHit === 'unsafe' ? 'destination-not-allowlisted' : `destination-${s.allowlistHit}`#1 `` | proposed unreachable: an unsafe V2 verdict means the destination is not on the allowlist (rules.ts:155-175) |
| 201 | `positionNow#if (!facts)#0` | proposed unreachable: the buy row is gone only if someone deletes it by hand |

### src/anti-rug/escape.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 25 | `startAntiRugEscape#if (pending.rugEventId !== rugEventId)#1` | reachable (money): a rug event whose confirm step failed after its escape began is evaluated again. **Covered (28-53):** `modules/anti-rug/escapeGaps.test.ts`, of a rug whose confirm gate lost its block listener |
| 31 | `startAntiRugEscape#if (pending.inFlight)#1` | reachable (money): a second rug event hits the position while its failed escape waits for the next block. **Covered (28-53):** `modules/anti-rug/escapeGaps.test.ts`, waits for the next block when a second rug |
| 61 | `attemptAntiRugEscape#err instanceof Error ? err.message : String(err)#0` | reachable (money): the anti-rug exit fails on a database error before the sell. **not reached (28-53):** the dispatch contains every error of the exit itself (src/anti-rug/exitTrigger.ts:260-288), and the breaker's database reads and writes are contained too (src/anti-rug/circuitBreaker.ts:118-128, 151-163), so nothing is thrown to this catch |
| 110 | `onEscapeBlock#if (pending.lastBlock !== null && block <= pending.lastBlock)#0` | reachable (money): the node's block number goes back by one and comes forward again. **Covered (28-53):** `modules/anti-rug/escapeGaps.test.ts`, is retried once per block |
| 120 | `onEscapeBlock#if (pending.blocksSeen > retryBlocks)#0` | reachable (money): an anti-rug exit keeps failing until its retry window ends. **Covered (28-53):** `modules/anti-rug/escapeGaps.test.ts`, is retried once per block |
| 174 | `logEscapeTickerFailed#err instanceof Error ? err.message : String(err)#0` | reachable (money): an anti-rug exit fails and the block-listener install for its retry is refused. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, a live anti-rug exit fails and the listener for its retries is refused |
| 188 | `_getPendingEscapeForTesting#pendingEscapes.get(chain)?.values() ?? []#0` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting). **Covered (28-53)**, so it left the approved list: `modules/anti-rug/escapeGaps.test.ts`, waits for the next block when a second rug (it reads the pending exit through this hook) |
| 188 | `_getPendingEscapeForTesting#pendingEscapes.get(chain)?.values() ?? []#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 189 | `_getPendingEscapeForTesting#if (positionKey(p.position.ref) === key)#0` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting). **Covered (28-53)**, so it left the approved list: `modules/anti-rug/escapeGaps.test.ts`, waits for the next block when a second rug (it reads the pending exit through this hook) |
| 189 | `_getPendingEscapeForTesting#if (positionKey(p.position.ref) === key)#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 61 | `attemptAntiRugEscape#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 174 | `logEscapeTickerFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 107 | `onEscapeBlock#if (!perChain)#0` | proposed unreachable: the block listener is removed in the same step the last pending escape goes (registry.ts:199-206) |
| 113 | `onEscapeBlock#if (!isRegistered(position))#0` | proposed unreachable: closing a position removes its pending escape in the same step (registry.ts:236) |

### src/anti-rug/eventState.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 124 | `claim#if (ev.status === 'unsafe')#0` | reachable (money): two V2 rug logs of one transaction are both judged unsafe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V2: two Burns of one transaction |
| 135 | `markUnknown#if (ev.status === 'closed-safe')#0` | reachable (money): an evaluation fails after its event was already closed as safe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, the event was closed as safe while a read of it was still out |
| 136 | `markUnknown#if (ev.status !== 'open')#0` | reachable (money): an evaluation fails after another log of the event was judged unsafe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, the evaluation of one log fails after another log |
| 205 | `_getPendingV3BurnForTesting#if (p.poolAddress === pool && (!found \|\| p.burnBlockNumber >= found.burnBlockNumber))#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 205 | `_getPendingV3BurnForTesting#p.poolAddress === pool && (!found \|\| p.burnBlockNumber >= found.burnBlockNumber)#2` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 88 | `v3PositionKey#t[1] ?? ''#1` | proposed unreachable: a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |
| 88 | `v3PositionKey#t[2] ?? ''#1` | proposed unreachable: a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |
| 88 | `v3PositionKey#t[3] ?? ''#1` | proposed unreachable: a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |
| 129 | `release#if (ev.status === 'unsafe')#1` | proposed unreachable: only an evaluation that took the event gives it back (evaluate.ts:149, 233) |
| 171 | `holdForGate#if (eventBlock === undefined)#0` | proposed unreachable: a gate always gets the block number of its log (evaluate.ts:113-122, 200-209) |
| 182 | `releaseGateHold#if (!perChain)#0` | proposed unreachable: each gate is released once, by the one path that ends it (confirmGate.ts:66, 83, 153). **Covered (28-53)**, so it left the approved list: `modules/anti-rug/escapeGaps.test.ts`, of a rug whose confirm gate lost its block listener |

### src/anti-rug/events.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 107 | `` rugEventIdOf#log.transactionHash ? log.transactionHash.toLowerCase().slice(0, 18) : `${(log.blockHash ?? 'unknown').toLowerCase().slice(0, 18)}#${String(log.index ?? '?')}`#1 `` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 109 | `rugEventIdOf#log.blockHash ?? 'unknown'#0` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 109 | `rugEventIdOf#log.blockHash ?? 'unknown'#1` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 109 | `rugEventIdOf#log.index ?? '?'#0` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 109 | `rugEventIdOf#log.index ?? '?'#1` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |

### src/anti-rug/exitTrigger.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 31 | `formatReasonDetail#signals.sellSimSlippagePct ?? signals.v2ReservePctBelow ?? 'n/a'#2` | proposed unreachable: an unsafe verdict carries the V2 or the V3 loss percentage (rules.ts:169, 285) |

### src/anti-rug/exitTrigger.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 280 | `dispatchAntiRugExit#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |

### src/anti-rug/httpPoll.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 59 | `startHttpPollingAntiRug#state.httpPollRewindTo === null ? cp.resumeFrom : Math.min(state.httpPollRewindTo, cp.resumeFrom)#1` | reachable (money): two positions resume on a poll-only chain before the next poll. **not reached (28-53):** one start arms a chain with its resume point once (src/app/resumeAntiRug.ts:168-182, 463-478); a second resume arm follows only a failed one, and on a chain without a WebSocket nothing fails after the rewind is set (httpPoll.ts:56-69) |
| 74 | `startHttpPollingAntiRug#chainStateRow ? chainStateRow.last_seen_block : null#1` | reachable (money): the first position on a poll-only chain with no stored checkpoint. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, starts at the head, and stores it (the poller called directly: AUD-ANTIRUG-045's row comes first on the bot's own path) |
| 75 | `startHttpPollingAntiRug#if (chainStateRow)#1` | reachable (money): the first position on a poll-only chain with no stored checkpoint. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, starts at the head, and stores it (the poller called directly: AUD-ANTIRUG-045's row comes first on the bot's own path) |
| 80 | `startHttpPollingAntiRug#if (cp.resumeFrom !== null && cp.resumeFrom < lastBlock)#0` | reachable (money): restart on a poll-only chain where a recovered buy moved the checkpoint first. **not reached (28-53):** on a chain without a WebSocket only the poller moves the stored checkpoint, and once it runs a resume takes the rewind path instead (httpPoll.ts:56-69), so a poller's first start finds the resume point equal to the stored block |
| 92 | `startHttpPollingAntiRug#if (!readNow(() => state.httpPolling))#0` | reachable: shutdown while the anti-rug poller reads its first head. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while it reads that first head |
| 228 | `stopAntiRugHttpPollers#if (state.httpPollTimer)#1` | reachable: shutdown while the anti-rug poller reads its first head. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while it reads that first head |
| 102 | `startHttpPollingAntiRug#if (tickRunning \|\| state.httpPollTimer !== timer)#0` | reachable: a poll takes longer than the poll interval. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a poll that takes longer than the interval |
| 107 | `startHttpPollingAntiRug#if (state.httpPollRewindTo < lastBlock)#1` | reachable (money): the resume asks a running poller for a block it has not passed. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a restart whose resume asks for the checkpoint |
| 111 | `startHttpPollingAntiRug#if (state.httpPollTimer !== timer)#0` | reachable: shutdown while an anti-rug poll waits for the head, the logs or a verdict. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while a poll waits for |
| 132 | `startHttpPollingAntiRug#if (state.httpPollTimer !== timer) [2]#0` | reachable: shutdown while an anti-rug poll waits for the head, the logs or a verdict. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while a poll waits for |
| 140 | `startHttpPollingAntiRug#if (state.httpPollTimer !== timer) [3]#0` | reachable: shutdown while an anti-rug poll waits for the head, the logs or a verdict. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while a poll waits for |
| 162 | `startHttpPollingAntiRug#if (state.httpPollTimer === timer)#1` | reachable: shutdown while an anti-rug poll waits for the head, the logs or a verdict. **Covered (28-53):** `modules/anti-rug/httpPollGaps.test.ts`, a shutdown while a poll waits for |
| 155 | `startHttpPollingAntiRug#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 214 | `noteHttpPollResult#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 49 | `startHttpPollingAntiRug#if (!state)#0` | proposed unreachable: the caller creates the state first (detector.ts:336-362) |
| 148 | `startHttpPollingAntiRug#persistedCheckpoint(chainName) ?? 0#1` | proposed unreachable: the poller stores a checkpoint before its first poll (httpPoll.ts:73-85) |
| 214 | `noteHttpPollResult#err instanceof Error ? err.message : String(err)#0` | proposed unreachable: every step inside catches its own errors (httpPoll.ts:186-211) |

### src/anti-rug/lifecycle.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 155 | `onAntiRugLifecycle#err instanceof Error ? err.message : String(err)#0` | reachable: the database is locked when a backfill stores its checkpoint (after a heartbeat, a coverage proof, an uncovered chain and a reconnect). **Covered (28-53):** `triage/AUD-ANTIRUG-047.test.ts`, missed-blocks-never-read (knownBug) |
| 80 | `onAntiRugLifecycle#if (state.disconnectTimer)#0` | reachable (money): two disconnects within the 60 s alert wait. **Covered (28-53):** `triage/AUD-ANTIRUG-048.test.ts`, lost-during-a-reattach (knownBug) |
| 84 | `onAntiRugLifecycle#if (state.healthState === 'connected')#0` | reachable (money): a position registers during a disconnect, so the health reads connected when the 60 s alert timer fires. **Covered (28-53):** `triage/AUD-ANTIRUG-048.test.ts`, lost-during-a-registration (knownBug) |
| 155 | `onAntiRugLifecycle#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 162 | `onAntiRugLifecycle#if (event.lastPongAt !== undefined)#1` | proposed unreachable: every heartbeat carries its last answer time (src/infra/providers/wsHealth.ts:81) |

### src/anti-rug/registry.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 238 | `unregisterAntiRugPosition#if (bucket.length === 0)#1` | reachable (money): two positions on one pool, one closes, and the other's record is moved to its trades row. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, two positions on one pool |
| 271 | `rebindAntiRugPosition#if (!p)#0` | reachable (money): two positions on one pool, one closes, and the other's record is moved to its trades row. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, two positions on one pool |
| 267 | `rebindAntiRugPosition#if (!perChain)#0` | reachable (money): a landed buy armed in memory whose pool read fails, then its row is written (nothing registered yet). **Covered (28-53):** `triage/AUD-BUY-074.test.ts`, no-antirug-after-late-record (knownBug) |
| 275 | `rebindAntiRugPosition#if (tradeId !== null)#1` | proposed unreachable: the only caller passes a trade id (intentArm.ts:292) |

### src/anti-rug/rugEvents.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 152 | `retryRugEvent#if (r.lastBlock !== null && block <= r.lastBlock)#0` | reachable (money): the node's block number goes back by one and comes forward again. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, the reads keep failing: each block counts once |
| 92 | `closeCompleteRugEvents#if (transfer && !ev.logs.some((l) => l.topics[0] === PAIR_BURN_TOPIC))#0` | reachable (money): an LP transfer to the pool whose burn never comes. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, an LP move into the pair whose Burn never comes |
| 105 | `closeCompleteRugEvents#if (ev.status !== 'open' && block - ev.blockNumber > retention)#0` | reachable (money): a handled rug event grows older than the kept block range. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, a handled event is forgotten |
| 107 | `closeCompleteRugEvents#if (perPosition.size === 0)#0` | reachable (money): a handled rug event grows older than the kept block range. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, a handled event is forgotten |
| 152 | `retryRugEvent#r.lastBlock !== null && block <= r.lastBlock#1` | reachable (money): a rug event's retry succeeds on the next block. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, a retry that finds the pool untouched |
| 155 | `retryRugEvent#if (!r.due && !r.inFlight)#0` | reachable (money): a rug event's retry succeeds on the next block. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, a retry that finds the pool untouched |
| 163 | `retryRugEvent#if (r.blocksSeen > retryBlocks)#0` | reachable (money): a rug event cannot be evaluated until its retry window ends. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, the reads keep failing: each block counts once |
| 235 | `logTickerFailed#err instanceof Error ? err.message : String(err)#0` | reachable (money): the rug-event ticker's block-listener install is refused. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: that is logged |
| 112 | `closeCompleteRugEvents#if (ticker)#1` | reachable (money): the rug-event ticker's install throws at once, and the log poller closes the chain's last rug event. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its listener throws at once |
| 71 | `closeCompleteRugEvents#if (p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber)#0` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 71 | `closeCompleteRugEvents#p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber#1` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 71 | `closeCompleteRugEvents#p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber#2` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 202 | `retryRugEvent#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 235 | `logTickerFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 34 | `rugEventFor#mayBeMissing(logEvent.transactionHash) ?? ''#1` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 83 | `closeCompleteRugEvents#mayBeMissing(p.burnEvent.transactionHash) ?? ''#1` | proposed unreachable: ethers logs always carry their transaction hash (type Log) |
| 202 | `retryRugEvent#err instanceof Error ? err.message : String(err)#0` | proposed unreachable: the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |
| 207 | `retryRugEvent#if (ev.status === 'open')#0` | proposed unreachable: the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |
| 207 | `retryRugEvent#if (ev.status === 'open')#1` | proposed unreachable: the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |

### src/anti-rug/signals/confirmGate.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 27 | `reReadFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 46 | `reReadFailed#err instanceof Error ? err.message : String(err) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |

### src/anti-rug/signals/confirmGate.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 91 | `onConfirmBlock#if (gate.lastBlock !== null && currentBlock <= gate.lastBlock)#0` | reachable (money): the node's block number goes back by one and comes forward again. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, its re-read fails at the confirm block |
| 151 | `installFailed#if (gate.done)#0` | reachable (money): the confirm gate's block-listener install is refused after the listener already ran. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, the refusal comes after the gate already confirmed the rug |
| 201 | `blockListenerFailed#if (blockListenerAlerted.has(alertKey))#0` | reachable (money): the confirm gate's block-listener install is refused twice for one rug event (one alert). **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused twice for one rug event |
| 195 | `blockListenerFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |

### src/anti-rug/signals/evaluate.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 105 | `evaluateV2MultiSignal#if (event && !event.claim())#0` | reachable (money): two V2 rug logs of one transaction are both judged unsafe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V2: two Burns of one transaction |
| 195 | `evaluateV3MultiSignal#if (event && !event.claim())#0` | reachable (money): two V3 rug logs of one transaction are both judged unsafe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V3: two Collects of one transaction |
| 219 | `evaluateV3MultiSignal#err instanceof Error ? err.message : String(err)#0` | reachable (money): the V3 pool read fails while a rug log is evaluated. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V3: the pool read fails while a Collect is judged |
| 232 | `evaluateV3MultiSignal#if (event)#0` | reachable (money): the V3 pool read fails while a rug log is evaluated. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V3: the pool read fails while a Collect is judged |
| 233 | `evaluateV3MultiSignal#if (claimed)#1` | reachable (money): the V3 pool read fails while a rug log is evaluated. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V3: the pool read fails while a Collect is judged |
| 233 | `evaluateV3MultiSignal#if (claimed)#0` | reachable (money): the head read fails after a V3 rug was judged unsafe. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, V3: the head read of the confirm gate fails |
| 278 | `runTimeout#if (!pending \|\| pending.burnBlockNumber !== burnBlockNumber)#0` | reachable (money): a second burn of the same V3 position arrives inside the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, the refusal comes after the listener was already added (a second Burn itself never gets here: its arrival removes the first watcher, evaluate.ts:265-267) |
| 289 | `runTimeout#if (!isRegistered(position))#0` | reachable (money): the V3 position closes inside the grace window. **Covered (28-53):** `modules/anti-rug/rugEventGaps.test.ts`, a V3 position sold inside the grace window |
| 349 | `watcherFailed#if (!pending \|\| pending.blockHandler !== blockHandler)#1` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 349 | `watcherFailed#!pending \|\| pending.blockHandler !== blockHandler#0` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 349 | `watcherFailed#!pending \|\| pending.blockHandler !== blockHandler#1` | reachable (money): the V3 grace watcher's block-listener install is refused, and the next blocks end the grace window. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, its block listener is refused: one alert, nothing is sent at once |
| 349 | `watcherFailed#if (!pending \|\| pending.blockHandler !== blockHandler)#0` | reachable (money): the V3 grace watcher's install is refused after a Collect or a later burn took its place. **Covered (28-53):** `modules/anti-rug/blockListenerRefused.test.ts`, the refusal comes after the Collect took the Burn |
| 132 | `evaluateV2MultiSignal#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 219 | `evaluateV3MultiSignal#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 47 | `evaluateV2MultiSignal#if (!destination)#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 175 | `evaluateV3MultiSignal#if (!destination)#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 463 | `evaluateRugSignals#decodeDestination(logEvent) ?? ''#1` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 92 | `evaluateV2MultiSignal#sig.lockerName ?? ''#1` | proposed unreachable: every allowlist entry has a name (src/anti-rug/allowlist.ts:72-76) |
| 232 | `evaluateV3MultiSignal#if (event)#1` | proposed unreachable: the only callers pass the event (src/anti-rug/dispatch.ts, evaluate.ts:457-476). **Covered (28-53)**, so it left the approved list: `modules/anti-rug/signalRules.test.ts`, a price quote the node does not answer (called with no rug event) |
| 475 | `evaluateRugSignals#if (topic0 === POOL_COLLECT_TOPIC)#1` | proposed unreachable: the subscription asks only for these four events (subscription.ts, httpPoll.ts:128) |

### src/anti-rug/signals/rules.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 142 | `evaluateV2Signals#position.baseline.v2Token1Reserve ?? '0'#1` | reachable (money): an old V2 baseline row without its second reserve. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a baseline row without its second reserve |
| 164 | `evaluateV2Signals#baselineReserve1 === 0n ? 10000n : (currentReserve1 * 10000n) / baselineReserve1#0` | reachable (money): an old V2 baseline row without its second reserve. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a baseline row without its second reserve |
| 149 | `evaluateV2Signals#baselineSupply === 0n ? 0n : 10000n - (currentSupply * 10000n) / baselineSupply#0` | reachable (money): a V2 baseline that was read as 0. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a baseline read as 0 has nothing to measure a removal against |
| 163 | `evaluateV2Signals#baselineReserve0 === 0n ? 10000n : (currentReserve0 * 10000n) / baselineReserve0#0` | reachable (money): a V2 baseline that was read as 0. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a baseline read as 0 has nothing to measure a removal against |
| 207 | `v3Signal3ReferenceAmount#if (r > 0n)#1` | reachable (money): a rug on a V3 position that holds under 1000 raw units (999 and 1). **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, holding 999 raw units, then 1, then 0 |
| 208 | `v3Signal3ReferenceAmount#heldRaw > 0n ? 1n : 0n#0` | reachable (money): a rug on a V3 position that holds under 1000 raw units (999 and 1). **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, holding 999 raw units, then 1, then 0 |
| 324 | `evaluateV3Signals#referenceAmount === heldAmount ? referenceOut : await quote(heldAmount)#0` | reachable (money): a rug on a V3 position that holds under 1000 raw units (999 and 1). **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, holding 999 raw units, then 1, then 0 |
| 264 | `evaluateV3Signals#baselineLiquidity === 0n ? 0n : 10000n - (currentLiquidity * 10000n) / baselineLiquidity#0` | reachable (money): a V3 baseline whose active liquidity was 0. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a baseline whose active liquidity was 0 |
| 309 | `evaluateV3Signals#if (heldAmount === 0n)#0` | reachable (money): a rug on a V3 position whose tokens are already gone. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, holding 999 raw units, then 1, then 0 |
| 314 | `evaluateV3Signals#position.feeTier ?? position.baseline.v3FeeTier ?? 3000#1` | reachable (money): a rug on an old V3 position without a fee tier. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a position with no fee tier of its own |
| 342 | `evaluateV3Signals#errMsg.toLowerCase().includes('reverted') \|\| errMsg.toLowerCase().includes('insufficient')#1` | reachable (money): the V3 price quote fails with a network error, not a revert. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a price quote the node does not answer gives no verdict |
| 343 | `evaluateV3Signals#if (!isRevert)#0` | reachable (money): the V3 price quote fails with a network error, not a revert. **Covered (28-53):** `modules/anti-rug/signalRules.test.ts`, a price quote the node does not answer gives no verdict |
| 341 | `evaluateV3Signals#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 78 | `decodeDestination#if (indexed === undefined)#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 85 | `decodeDestination#if (indexed === undefined) [2]#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 92 | `decodeDestination#if (indexed === undefined) [3]#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 95 | `decodeDestination#if (topic0 === POOL_COLLECT_TOPIC)#1` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 101 | `decodeDestination#if (indexed === undefined) [4]#0` | proposed unreachable: the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |
| 124 | `evaluateV2Signals#if (!position.baseline.v2LpTotalSupply \|\| !position.baseline.v2Token0Reserve)#0` | proposed unreachable: a V2 baseline is stored with its supply and reserve or not at all (src/anti-rug/lpBaseline.ts:131-140) |
| 208 | `v3Signal3ReferenceAmount#heldRaw > 0n ? 1n : 0n#1` | proposed unreachable: a held amount of 0 is handled just before (rules.ts:309). **Covered (28-53)**, so it left the approved list: `modules/anti-rug/signalRules.test.ts`, holding 999 raw units, then 1, then 0 (called with 0) |
| 246 | `evaluateV3Signals#if (!position.baseline.v3ActiveLiquidity)#0` | proposed unreachable: a V3 baseline is stored with its liquidity or not at all (src/anti-rug/lpBaseline.ts:149-155) |
| 289 | `evaluateV3Signals#if (v3Dex.dexType !== 'v3')#0` | proposed unreachable: a V3 position is registered with its V3 DEX (detector.ts:241) |
| 314 | `evaluateV3Signals#position.feeTier ?? position.baseline.v3FeeTier ?? 3000#2` | proposed unreachable: a V3 baseline always stores the fee tier (src/anti-rug/lpBaseline.ts:149-155) |

### src/anti-rug/subscription.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 75 | `refreshRugLogSubscription#if (state.rugSub)#0` | reachable (money): the WebSocket reconnects under a live rug-log subscription. **not reached (28-53):** on a new connection the owner first re-attaches anti-rug, which clears the old subscription (src/anti-rug/lifecycle.ts:23-31), and every other refresh runs in the owner's queue after it (src/infra/providers/wsOwner.ts #finishAttempt) |
| 151 | `subscribeRugLogs#if (timedOut && !sp.destroyed)#0` | reachable (money): the node confirms a rug-log subscription after the time limit. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, comes after the time limit |
| 151 | `subscribeRugLogs#timedOut && !sp.destroyed#1` | reachable (money): the node confirms a rug-log subscription after the time limit. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, comes after the time limit |
| 160 | `subscribeRugLogs#if (sp.destroyed)#0` | reachable (money): the socket closes while a rug-log subscription waits for its answer. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, never comes and the bot shuts its socket down while it waits |
| 172 | `subscribeRugLogs#if (sp.destroyed) [2]#0` | reachable (money): the socket closes while a rug-log subscription waits for its answer. **not reached (28-53):** ethers rejects an answer that reaches a destroyed provider (provider-jsonrpc.js:281-283), so the catch above answers it (subscription.ts:160) |
| 176 | `_handleMessage#if (!handle.active)#0` | reachable (money): a rug-log message arrives on a subscription that was just dropped. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, on a subscription that was just replaced is ignored |
| 182 | `_handleMessage#err instanceof Error ? err.message : String(err)#0` | reachable (money): the node sends a rug-log message that cannot be read. **Covered (28-53):** `modules/anti-rug/subscriptionGaps.test.ts`, that cannot be read is logged and left out |
| 104 | `refreshRugLogSubscription#ctx.wsOwner ?? null#1` | proposed unreachable: a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |
| 142 | `subscribeRugLogs#if (!sp)#0` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 205 | `dropRugSubscription#if (sp && sub.id !== null)#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 213 | `dropRugSubscription#if (filter && dispatcher)#0` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 213 | `dropRugSubscription#if (filter && dispatcher)#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 213 | `dropRugSubscription#filter && dispatcher#0` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 213 | `dropRugSubscription#filter && dispatcher#1` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 218 | `dropRugSubscription#err instanceof Error ? err.message : String(err)#0` | proposed unreachable: a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |
| 165 | `subscribeRugLogs#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 182 | `_handleMessage#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 218 | `dropRugSubscription#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 202 | `dropRugSubscription#if (!sub)#0` | proposed unreachable: a provider is marked subscribed only together with its subscription (subscription.ts:99-102) |

## nonce (`src/infra/concurrency/`): 58 uncovered arms

### src/infra/concurrency/exitManager.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 167 | `requestAntiRugUpgrade#if (entry === undefined \|\| entry.ticket === null)#0` | reachable (money): a second anti-rug exit arrives while an anti-rug exit of the token runs. **Covered (28-53):** `modules/infra/exitManager.test.ts`, a second anti-rug exit arrives while an anti-rug exit runs |
| 173 | `requestAntiRugUpgrade#if (entry.upgrade.signal?.aborted === true && signal?.aborted !== true)#1` | reachable (money): a third anti-rug exit arrives while a second still waits to take the running exit over. **Covered (28-53):** `modules/infra/exitManager.test.ts`, a third anti-rug exit arrives while a second still waits |
| 223 | `whenAntiRugUpgradeRequested#if (antiRugUpgradeRequested(chainName, tokenAddress))#0` | reachable (money): an anti-rug exit asks for the takeover just before the running exit starts its wait. **Covered (28-53):** `modules/infra/exitManager.test.ts`, a running exit that starts its wait after the takeover was asked for |
| 231 | `dispose#if (current === undefined)#0` | reachable (money): the running exit ends its wait after the takeover request already woke it. **Covered (28-53):** `modules/infra/exitManager.test.ts`, a running exit that starts its wait after the takeover was asked for |
| 329 | `registerExitMonitor#if (previous)#0` | reachable (money): a position's exit monitor is started again while its old timer runs. **Covered (28-53):** `modules/infra/exitManager.test.ts`, starting a position's monitor again stops its old timer |
| 336 | `` rebindExitMonitor#if (!key.startsWith(`${chainName}:`))#0 `` | reachable (money): a position held in memory moves to its trades row while another chain and another token are polled. **Covered (28-53):** `modules/infra/exitManager.test.ts`, starting a position's monitor again stops its old timer |
| 338 | `rebindExitMonitor#if (!interval)#0` | reachable (money): a position held in memory moves to its trades row while another chain and another token are polled. **Covered (28-53):** `modules/infra/exitManager.test.ts`, starting a position's monitor again stops its old timer |
| 233 | `dispose#if (i < 0)#0` | proposed unreachable: one exit per token waits at a time (the sell lock), so the list holds only its own wait |
| 235 | `dispose#if (current.length === 0)#1` | proposed unreachable: one exit per token waits at a time (the sell lock), so the list holds only its own wait |
| 243 | `markAntiRugAttempt#if (entry)#1` | proposed unreachable: the exit that calls this holds the sell lock (fullSell.steps.private.ts:42-49) |
| 341 | `rebindExitMonitor#if (previous && previous !== interval)#0` | proposed unreachable: the trade id was created in the same step, so no monitor exists under it yet (intentArm.ts:109-119) |
| 341 | `rebindExitMonitor#previous && previous !== interval#1` | proposed unreachable: the trade id was created in the same step, so no monitor exists under it yet (intentArm.ts:109-119) |
| 353 | `clearExitMonitor#if (!positions \|\| !interval)#0` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |
| 353 | `clearExitMonitor#if (!positions \|\| !interval)#1` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |
| 353 | `clearExitMonitor#!positions \|\| !interval#0` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |
| 353 | `clearExitMonitor#!positions \|\| !interval#1` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |
| 356 | `clearExitMonitor#if (positions.size === 0)#0` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |
| 356 | `clearExitMonitor#if (positions.size === 0)#1` | proposed unreachable: nothing in the bot calls this function (clearExitMonitor) |

### src/infra/concurrency/nonceAuthority.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 402 | `stepAsideFor#if (head === undefined)#0` | reachable (money): the anti-rug op gives up while the running sell waits for its last attempt to end. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, a lend with no priority op waiting throws and names none |
| 481 | `withNonceLock#locks.get(key)?.holder?.op ?? null#1` | reachable (money): a caller gives up in the moment it gets the wallet lock, with nobody else waiting. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, a caller gives up in the moment it gets the free wallet |
| 572 | `ticketLockWait#locks.get(q.key)?.holder?.op ?? null#1` | reachable: the Emergency Sell view asks who holds the wallet between two steps of an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 366 | `lendToPriorityFor#lock.priority.map((q) => q.op).join(', ') \|\| 'none'#1` | reachable: direct case on the real lock: a lend with no priority op waiting. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, a lend with no priority op waiting throws and names none |
| 359 | `lendToPriorityFor#if (!lock \|\| lock.holder !== holder \|\| !holder.active)#0` | reachable: direct case on the real lock: a scope is used after its op ended, or while its lock is lent. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, after its op ended while another op holds the wallet; while its lock is lent |
| 399 | `stepAsideFor#if (!lock \|\| lock.holder !== holder \|\| !holder.active \|\| holder.lane !== 'routine')#0` | reachable: direct case on the real lock: a scope is used after its op ended, or while its lock is lent. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, after its op ended while another op holds the wallet; while its lock is lent |
| 532 | `yieldRequested#if (!holder.active)#0` | reachable: direct case on the real lock: a scope is used after its op ended, or while its lock is lent. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, after its op ended while another op holds the wallet; while its lock is lent |
| 540 | `whenYieldRequested#if (!lock \|\| lock.holder !== holder)#0` | reachable: direct case on the real lock: a scope is used after its op ended, or while its lock is lent. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, after its op ended while another op holds the wallet; while its lock is lent |
| 546 | `priorityWaiterOps#lock === undefined \|\| lock.holder !== holder ? [] : lock.priority.map((w) => w.op)#0` | reachable: direct case on the real lock: a scope is used after its op ended, or while its lock is lent. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, after its op ended while another op holds the wallet; while its lock is lent |
| 525 | `currentNonceLockScope#holder === undefined ? undefined : heldTokens.get(holder)#0` | reachable: direct case on the real lock: the scope is asked for outside any lock. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, asked for outside any lock, there is no scope |
| 526 | `currentNonceLockScope#if (!holder \|\| !holder.active \|\| token === undefined)#0` | reachable: direct case on the real lock: the scope is asked for outside any lock. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, asked for outside any lock, there is no scope |
| 122 | `finish#if (t.finished)#0` | proposed unreachable: each exit run finishes its ticket once (fullSell.ts:185, 216, 264; partialSell.ts:111) |
| 133 | `promote#if (!lock)#0` | proposed unreachable: checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |
| 203 | `release#if (!lock \|\| lock.holder !== holder)#0` | proposed unreachable: checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |
| 285 | `endRunHold#if (!lock)#0` | proposed unreachable: checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |
| 289 | `endRunHold#if (h === undefined)#0` | proposed unreachable: checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |
| 315 | `finishTakerTurn#if (!lock \|\| lock.holder !== taker \|\| g === null)#0` | proposed unreachable: checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |
| 210 | `release#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 247 | `holdForRun#run.priorityAt ?? Date.now()#1` | proposed unreachable: a priority request sets this time before it gets the lock (nonceAuthority.ts:469) |
| 291 | `endRunHold#if (h.timer !== null)#1` | proposed unreachable: a hold always gets its timer when it is created (nonceAuthority.ts:254) |
| 379 | `settle#if (g.result === null)#1` | proposed unreachable: each takeover path settles the lent nonce once and then drops it (flashbots.ts:107-136, bloxroute.ts:120-138, passthrough.ts:127) |
| 450 | `withNonceLock#opts.op ?? 'unnamed'#1` | proposed unreachable: every caller names its op (src/exit/sellPolicy.ts:58-68) |
| 583 | `_resetNonceChainsForTesting#if (h.timer !== null)#0` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |
| 583 | `_resetNonceChainsForTesting#if (h.timer !== null)#1` | proposed unreachable: only a test hook runs this code; no bot code calls it (names ending in ForTesting) |

### src/infra/concurrency/nonceLockQueue.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 180 | `armTimer#lock.holder?.op ?? null#1` | reachable (money): a routine op's wait times out while the wallet is kept free for an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 181 | `armTimer#heldBy ?? 'nobody'#1` | reachable (money): a routine op's wait times out while the wallet is kept free for an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 197 | `armTimer#heldBy ?? 'nobody' [2]#1` | reachable (money): a routine op's wait times out while the wallet is kept free for an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 199 | `armTimer#heldBy ?? 'unknown'#1` | reachable (money): a routine op's wait times out while the wallet is kept free for an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 216 | `onAbort#lock.holder?.op ?? null#1` | reachable (money): a routine op gives up its wait while the wallet is kept free for an anti-rug exit. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, between two steps of an anti-rug exit |
| 68 | `lockKey#if (typeof chain !== 'string' \|\| !/^[A-Za-z0-9_-]+$/.test(chain))#0` | reachable: direct case on the real lock: an empty chain name. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, an empty chain name; an empty wallet address |
| 70 | `lockKey#if (typeof walletAddress !== 'string' \|\| walletAddress === '')#0` | reachable: direct case on the real lock: an empty wallet address. **Covered (28-53):** `modules/infra/nonceLockGuards.test.ts`, an empty chain name; an empty wallet address |
| 33 | `` promotedOp#op.startsWith('antirug.') ? op : `antirug.${op}`#1 `` | proposed unreachable: only exit.sell and exit.approve tickets are ever promoted (src/exit/sellPolicy.ts:58-68) |
| 94 | `abortReason#if (r instanceof Error)#1` | proposed unreachable: every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |
| 95 | `abortReason#r === undefined ? 'aborted' : reasonText(r)#0` | proposed unreachable: every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |
| 95 | `abortReason#r === undefined ? 'aborted' : reasonText(r)#1` | proposed unreachable: every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |
| 164 | `end#if (w.timer !== null)#1` | proposed unreachable: only the lending holder waits without a timer, and nothing can end its wait (nonceAuthority.ts:321, no signal) |
| 179 | `armTimer#if (w.state !== 'queued')#0` | proposed unreachable: leaving the queue clears the timer and the abort listener in the same step |
| 214 | `onAbort#if (w.state !== 'queued')#0` | proposed unreachable: leaving the queue clears the timer and the abort listener in the same step |
| 231 | `enqueue#if (ticket?.promoted && lane === 'routine')#0` | proposed unreachable: a promoted ticket always asks in the priority lane (nonceAuthority.ts:448-449) |

### src/infra/concurrency/nonceLockTypes.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 59 | `NonceLockError.constructor#fields.chain ?? null#1` | proposed unreachable: every caller passes the chain (idsOf) |

## submission (`src/submission/`): 145 uncovered arms

### src/submission/mev/bids.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 206 | `attemptBid#r.field === 'maxPriorityFeePerGas' ? (a.tipCapKnob ?? 'the tip ceiling') : totalCeiling.knob#0` | reachable (money): a private sell's replacement is blocked by the tip ceiling. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, on a public-only chain, its mined transaction is reorged out and the bump |
| 206 | `attemptBid#a.tipCapKnob ?? 'the tip ceiling'#0` | reachable (money): a private sell's replacement is blocked by the tip ceiling. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, on a public-only chain, its mined transaction is reorged out and the bump |
| 63 | `classifyWaitError#if (isError(err, 'TRANSACTION_REPLACED'))#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 63 | `classifyWaitError#if (isError(err, 'TRANSACTION_REPLACED'))#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 65 | `classifyWaitError#mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 65 | `classifyWaitError#mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 65 | `classifyWaitError#mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null#2` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 65 | `classifyWaitError#mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null#3` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 66 | `classifyWaitError#if (err.reason === 'repriced' && receipt && hash)#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 66 | `classifyWaitError#if (err.reason === 'repriced' && receipt && hash)#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 66 | `classifyWaitError#err.reason === 'repriced' && receipt && hash#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 66 | `classifyWaitError#err.reason === 'repriced' && receipt && hash#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 66 | `classifyWaitError#err.reason === 'repriced' && receipt && hash#2` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 67 | `classifyWaitError#if (receipt.status === 1)#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 67 | `classifyWaitError#if (receipt.status === 1)#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 68 | `classifyWaitError#if (receipt.status === 0)#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 68 | `classifyWaitError#if (receipt.status === 0)#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 72 | `classifyWaitError#if (isError(err, 'CALL_EXCEPTION'))#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 72 | `classifyWaitError#if (isError(err, 'CALL_EXCEPTION'))#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 73 | `classifyWaitError#(err as { receipt?: TransactionReceipt \| null }).receipt ?? null#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 73 | `classifyWaitError#(err as { receipt?: TransactionReceipt \| null }).receipt ?? null#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 74 | `classifyWaitError#receipt?.hash ?? null#0` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 74 | `classifyWaitError#receipt?.hash ?? null#1` | proposed unreachable: nothing in the bot calls this function (classifyWaitError) |
| 203 | `attemptBid#a.tipCapWei ?? ('maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n)#1` | proposed unreachable: every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |
| 203 | `attemptBid#'maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n#0` | proposed unreachable: every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |
| 203 | `attemptBid#'maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n#1` | proposed unreachable: every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |
| 206 | `attemptBid#a.tipCapKnob ?? 'the tip ceiling'#1` | proposed unreachable: every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |
| 227 | `freshNonce#if (typeof raw.send !== 'function')#0` | proposed unreachable: the bot's provider always has send (type JsonRpcProvider) |

### src/submission/mev/bloxroute.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 112 | `openBloxrouteRun#applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n#1` | proposed unreachable: the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) (approved in Phase 27) |
| 147 | `takeoverGasPrice#if (r.kind === 'bid')#1` | proposed unreachable: a lender lends only after the same fee check passed with the same limits (approved in Phase 27) |
| 330 | `relaySignedTx#if (run.relayed.at(-1)?.hash === signedTxHash)#1` | proposed unreachable: this attempt's hash is always the last relayed one here (approved in Phase 27) |
| 356 | `cancelOpenNonce#currentNonceLockScope(chain.name, wallet.address)?.op ?? 'unlocked'#1` | proposed unreachable: the cancel runs only inside the wallet lock (approved in Phase 27) |
| 397 | `cancelOutcome#switch (settled.kind)#5` | proposed unreachable: this settle passes no upgrade signal (approved in Phase 27) |
| 416 | `cancelOutcome#if (settled.hash.toLowerCase() === last.hash.toLowerCase()) [2]#1` | proposed unreachable: a zero-value transfer to the own wallet cannot revert (approved in Phase 27) |

### src/submission/mev/bloxroute.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 72 | `BloxrouteMevStrategy.healthCheck#if (data.error && (data.error.code === 401 \|\| data.error.code === 403))#0` | reachable: the bloXroute health check answers 401 or 403. **Covered (28-53):** `modules/preflight/mevHealth.test.ts`, fails when bloXroute answers the ping with the error code |
| 72 | `BloxrouteMevStrategy.healthCheck#data.error && (data.error.code === 401 \|\| data.error.code === 403)#1` | reachable: the bloXroute health check answers 401 or 403. **Covered (28-53):** `modules/preflight/mevHealth.test.ts`, fails when bloXroute answers the ping with the error code |
| 72 | `BloxrouteMevStrategy.healthCheck#data.error && (data.error.code === 401 \|\| data.error.code === 403)#2` | reachable: the bloXroute health check answers 401 or 403. **Covered (28-53):** `modules/preflight/mevHealth.test.ts`, fails when bloXroute answers the ping with the error code |
| 221 | `BloxrouteMevStrategy.settleOpenNonce#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 43 | `BloxrouteMevStrategy.constructor#mevConfig.endpoint \|\| 'https://api.blxrbdn.com'#1` | proposed unreachable: the chain template always sets the endpoint (src/chain/templates.ts:108) |
| 223 | `BloxrouteMevStrategy.settleOpenNonce#if (scope === null)#0` | proposed unreachable: a bloXroute send ends only inside the wallet lock (approved in Phase 27) |

### src/submission/mev/bloxrouteCancel.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 40 | `cancelOnSigned#broadcast.leg ?? 'buy'#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 43 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined ? 'buy' : 'sell'#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 43 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 46 | `cancelOnSigned#if (!takeoverAlerted && alert)#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 46 | `cancelOnSigned#!takeoverAlerted && alert#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 46 | `cancelOnSigned#!takeoverAlerted && alert#1` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined ? 'buy' : 'sell' [2]#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined [2]#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `` cancelOnSigned#broadcast.token ? ` of \`${broadcast.token}\`` : ''#0 `` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 50 | `cancelOnSigned#err instanceof Error ? err.message : String(err)#0` | reachable (money): the database refuses the record of an anti-rug takeover while a buy's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a buy (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 43 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined ? 'buy' : 'sell'#1` | reachable (money): the database refuses the record of an anti-rug takeover while a sell's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a sell (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 43 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined#1` | reachable (money): the database refuses the record of an anti-rug takeover while a sell's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a sell (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined ? 'buy' : 'sell' [2]#1` | reachable (money): the database refuses the record of an anti-rug takeover while a sell's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a sell (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `cancelOnSigned#broadcast.leg === 'buy' \|\| broadcast.leg === undefined [2]#1` | reachable (money): the database refuses the record of an anti-rug takeover while a sell's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a sell (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 49 | `` cancelOnSigned#broadcast.token ? ` of \`${broadcast.token}\`` : ''#1 `` | reachable (money): the database refuses the record of an anti-rug takeover while a sell's bloXroute cancel settles. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, of a sell (the strategy called with a throwing record hook: the bot's own hooks contain the error) |
| 46 | `cancelOnSigned#if (!takeoverAlerted && alert)#1` | reachable (money): a second takeover of the same cancel cannot be recorded either. **Covered (28-53):** `modules/submission/cancelTakeoverRecord.test.ts`, whose second attempt on the lent nonce cannot be recorded either |
| 50 | `cancelOnSigned#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 40 | `cancelOnSigned#broadcast.leg ?? 'buy'#1` | proposed unreachable: every send names its leg (src/execution/submitBuy.ts:126, src/submission/txManager.ts:240, 394) |

### src/submission/mev/flashbots.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 123 | `openFlashbotsRun#applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n#1` | proposed unreachable: the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) (approved in Phase 27) |
| 158 | `signedTxOf#if (tx === undefined)#0` | proposed unreachable: the Flashbots library signs exactly the one transaction it is given |
| 373 | `acceptSentBundle#if (first === undefined \|\| !realHash)#0` | proposed unreachable: the Flashbots library computes each hash itself from the signed bytes (approved in Phase 27) |
| 376 | `acceptSentBundle#mayBeMissing(first.nonce) ?? a.nonce#1` | proposed unreachable: the Flashbots library always reads the nonce from the signed transaction (approved in Phase 27) |
| 484 | `decideAttemptBundle#decided?.receipt?.blockNumber ?? targetBlock#1` | proposed unreachable: an 'included' or 'reverted' answer always carries its receipt (approved in Phase 27) |
| 559 | `raceTakeoverBundle#result.waitUntilCannotLand ? result.waitUntilCannotLand().then(() => { ended = true; }) : Promise.resolve()#1` | proposed unreachable: every Flashbots attempt result carries this wait (approved in Phase 27) |

### src/submission/mev/flashbotsBundle.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 75 | `parseBuilders#builders.length > 0 ? builders : DEFAULT_MEV_BUILDERS.split(',').map((b) => b.trim())#1` | reachable: MEV_BUILDERS is set to commas only. **Covered (28-53):** `modules/submission/flashbotsMultiBuilder.test.ts`, an MEV_BUILDERS of commas only |

### src/submission/mev/gasMath.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 150 | `publicFeeOverrides#feeData.maxPriorityFeePerGas ?? 0n#1` | reachable (money): the node drops the base fee between two fee reads. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, priced while the node's base fee disappears |
| 294 | `exitL1FeeWei#(err as { shortMessage?: string }).shortMessage ?? err.message#1` | reachable (money): the L1 fee read times out. **Covered (28-53):** `modules/submission/exitL1Fee.test.ts`, refuses when the oracle is not answered within RPC_TIMEOUT_MS |
| 205 | `latestFeeMarket#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 220 | `latestFeeMarket#err instanceof Error ? err.message : String(err) [2]#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 294 | `exitL1FeeWei#err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? err.message) : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 402 | `computePublicExitReserveWei#applyGasMultiplier(baseFeeWei, SELL_GAS_BASEFEE_BUFFER) ?? baseFeeWei#1` | proposed unreachable: the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) |
| 407 | `computePublicExitReserveWei#applyGasMultiplier(l1FeeWei, SELL_GAS_BASEFEE_BUFFER) ?? l1FeeWei#1` | proposed unreachable: the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) |

### src/submission/mev/inclusion.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 50 | `run#if (r && r.status === 1)#1` | reachable (money): an inclusion re-check starts before the receipt is visible. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, starts before the receipt is visible |
| 55 | `run#base?.blockNumber ?? null#1` | reachable (money): an inclusion re-check never sees a receipt. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, never sees a receipt |
| 90 | `run#if (onFinality) [2]#1` | reachable (money): a transaction sent without a finality handler lands again in another block. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, with no finality handler |
| 95 | `run#nonceConsumedByOther ? ' (its nonce was used by another transaction)' : ''#0` | reachable (money): a landed transaction is reorged out and its nonce is used by another one. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, a transaction reorged out whose nonce another transaction used |
| 195 | `reconcileInclusion#if (receipt.status === 0)#1` | reachable (money): the node's receipt carries no status, in the window and at its last read. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, a receipt that carries no status decides nothing |
| 239 | `reconcileInclusion#if (finalReceipt.status === 0)#1` | reachable (money): the node's receipt carries no status, in the window and at its last read. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, a receipt that carries no status decides nothing |
| 215 | `reconcileInclusion#if (lenderRead.ok && lenderRead.value)#1` | reachable (money): a takeover's nonce is used by a transaction that is neither ours nor the lender's. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the nonce of a takeover is used by a transaction that is neither |
| 253 | `reconcileInclusion#if (lenderReceipt)#1` | reachable (money): a takeover's nonce is used by a transaction that is neither ours nor the lender's. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the nonce of a takeover is used by a transaction that is neither |
| 244 | `reconcileInclusion#if (!sawAdvancedNonce && lastNonceReadFailed)#0` | reachable (money): the last nonce read of the confirm window fails, and the read after it finds the nonce used and unused. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the last nonce read of the window fails |
| 246 | `reconcileInclusion#if (latest > submittedNonce) [2]#0` | reachable (money): the last nonce read of the confirm window fails, and the read after it finds the nonce used and unused. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the last nonce read of the window fails |
| 246 | `reconcileInclusion#if (latest > submittedNonce) [2]#1` | reachable (money): the last nonce read of the confirm window fails, and the read after it finds the nonce used and unused. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the last nonce read of the window fails |
| 253 | `reconcileInclusion#if (lenderReceipt)#0` | reachable (money): the lender's receipt appears only after the confirm window. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the lender's receipt appears only after the window |
| 281 | `resolveOutcome#if (outcome.outcome === 'included')#1` | reachable (money): an earlier attempt is found reverted, and once its nonce taken by another transaction, when a sell steps aside. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, its earlier attempt is found mined and reverted |
| 288 | `resolveOutcome#if (outcome.outcome === 'reverted')#0` | reachable (money): an earlier attempt is found reverted, and once its nonce taken by another transaction, when a sell steps aside. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, its earlier attempt is found mined and reverted |
| 288 | `resolveOutcome#if (outcome.outcome === 'reverted')#1` | reachable (money): an earlier attempt is found reverted, and once its nonce taken by another transaction, when a sell steps aside. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, another transaction used its earlier attempt's nonce |
| 294 | `resolveOutcome#if (outcome.outcome === 'landed-not-ours')#0` | reachable (money): an earlier attempt is found reverted, and once its nonce taken by another transaction, when a sell steps aside. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, another transaction used its earlier attempt's nonce |
| 294 | `resolveOutcome#if (outcome.outcome === 'landed-not-ours')#1` | reachable (money): an earlier attempt is found reverted, and once its nonce taken by another transaction, when a sell steps aside. **Covered (28-53):** `modules/submission/inclusionGaps.test.ts`, the block that used the nonce is reorged out while it decides |
| 115 | `startInclusionRecheck#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 61 | `run#if (!mayBeMissing(base))#0` | proposed unreachable: the loop above ends only with a receipt found (inclusion.ts:47-60) |

### src/submission/mev/passthrough.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 140 | `signAndBroadcast#if (!sendProvider)#0` | proposed unreachable: every chain's wallet is built with its provider (src/chain/context.ts) (approved in Phase 27) |
| 252 | `settledResult#if (settled.kind === 'antirug-takeover-due')#0` | proposed unreachable: the passthrough settle passes no upgrade signal (approved in Phase 27) |

### src/submission/mev/passthrough.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 105 | `PassthroughMevStrategy.sendTransaction#applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n#1` | proposed unreachable: the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) (approved in Phase 27) |

### src/submission/mev/reconcileConfig.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 17 | `specDefault#if (typeof d !== 'number')#0` | proposed unreachable: the three settings read here have number defaults in the same table |
| 147 | `buildReconcileConfig#reconcileChain?.name ?? '(none)'#1` | proposed unreachable: every caller passes its chain, which has a name |

### src/submission/mev/reconciliation.steps.attempt.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 112 | `belowBumpError#broadcast?.finality?.alert ?? alert#1` | proposed unreachable: every send that gets here has a finality alert (approved in Phase 27) |
| 256 | `lostRace#if (run.lostRaceResigned)#0` | proposed unreachable: a lost race drops the takeover, so a second one cannot happen (approved in Phase 27) |
| 359 | `exhaustedError#if (cfg.maxRetries < 0)#1` | proposed unreachable: the last attempt always returns or throws inside the loop, so only a budget of 0 gets here (reconciliation.ts:271-281) |

### src/submission/mev/reconciliation.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 174 | `stepAsideOrEnd#if (broadcast && broadcast.signedTxHash === hash)#1` | proposed unreachable: the hash was written to the handle a moment before (approved in Phase 27) |

### src/submission/mev/reconciliation.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 135 | `submitWithReconciliation#alert: (msg: string) => Promise<void> = async () => {}#0` | proposed unreachable: all three strategies pass their own alert (approved in Phase 27) |

### src/submission/mev/takeoverBid.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 18 | `takeoverBidOrThrow#if (r.kind === 'bid')#1` | proposed unreachable: a lender lends only after the same fee check passed with the same limits |

### src/submission/privateApproval.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 224 | `sendOneApproval#switch (outcome.kind)#2` | reachable (money): a public approval after a buy mines but reverts. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, that mines but reverts is an error |
| 224 | `sendOneApproval#switch (outcome.kind)#3` | reachable (money): the nonce of a public approval after a buy is used by another transaction, found and not found. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, whose nonce another transaction used (found on chain; too far back to be found) |
| 239 | `sendOneApproval#outcome.hash ?? 'a transaction the bot could not find'#0` | reachable (money): the nonce of a public approval after a buy is used by another transaction, found and not found. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, whose nonce another transaction used (found on chain; too far back to be found) |
| 239 | `sendOneApproval#outcome.hash ?? 'a transaction the bot could not find'#1` | reachable (money): the nonce of a public approval after a buy is used by another transaction, found and not found. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, whose nonce another transaction used (found on chain; too far back to be found) |
| 135 | `approvePrivatelyLocked#opts.caller ?? 'unnamed caller'#1` | proposed unreachable: every caller gives its name (armPosition.ts:121, sellTx.ts:381). **Covered (28-53)**, so it left the approved list: `modules/submission/settleGaps.test.ts`, that mines but reverts is an error (called with no caller name) |
| 136 | `approvePrivatelyLocked#if (currentNonceLockScope(ctx.chain.name, ctx.wallet.address) === null)#0` | proposed unreachable: every caller holds the wallet lock (sellTx.ts:381, privateApproval.ts:267) |
| 170 | `approvePrivatelyLocked#opts.currentAllowance === undefined ? 'unknown' : opts.currentAllowance.toString()#0` | proposed unreachable: a lent nonce reaches only exit approvals, which pass the allowance they read (sellTx.ts:381-385) |
| 224 | `sendOneApproval#switch (outcome.kind)#4` | proposed unreachable: this settle is given no upgrade signal and no earlier hashes, so no other outcome exists |

### src/submission/receiptDecoder.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 72 | `decodeReceipt#if (gasPrice == null)#0` | reachable: the receipt carries no effectiveGasPrice. **not reached (28-53):** ethers fills a missing gas price with 0n, so the guard never sees null: that is AUD-TX-077 (owner phase 29), whose knownBug test asserts the null and the warning |
| 32 | `argText#if (value === undefined \|\| value === null)#0` | proposed unreachable: ethers decodes these log values with a fixed signature, so they are present and text |
| 38 | `argLower#if (typeof value !== 'string')#0` | proposed unreachable: ethers decodes these log values with a fixed signature, so they are present and text |

### src/submission/txManager.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 35 | `createMevStrategy#switch (chain.mevStrategy)#3` | proposed unreachable: every MEV strategy has its own case (type mevStrategy) |
| 90 | `sendTxWithRetry#if (asUnknown(providerOrCtx) === null \|\| typeof providerOrCtx !== 'object' \|\| !('chain' in providerOrCtx) \|\| !('httpProvider' in providerOrCtx))#0` | proposed unreachable: every caller passes its chain context (type ChainContext) |
| 283 | `escalatePrivateSell#e instanceof Error ? e.message : String(e)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 428 | `escalatePrivateBuy#e instanceof Error ? e.message : String(e)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors |
| 383 | `escalatePrivateBuy#isRefusal: (e: unknown) => boolean = () => false#0` | proposed unreachable: the only caller passes this check (deliberateBuy.steps.ts:188) |

### src/submission/txSettle.steps.replace.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 31 | `higherBid#a.gasPrice > b.gasPrice ? a.gasPrice : b.gasPrice#0` | reachable (money): a stuck transaction is replaced after the market fee fell (legacy and EIP-1559). **not reached (28-53):** it only runs on a bid replacementBid gave (txSettle.steps.replace.ts:93, 171-184), which is at least 12.5% above the last bid on every field or is refused (src/submission/mev/bids.ts:171-194), so the last bid is never the higher one, whatever the market fee does |
| 34 | `higherBid#a.maxFeePerGas > b.maxFeePerGas ? a.maxFeePerGas : b.maxFeePerGas#0` | reachable (money): a stuck transaction is replaced after the market fee fell (legacy and EIP-1559). **not reached (28-53):** it only runs on a bid replacementBid gave (txSettle.steps.replace.ts:93, 171-184), which is at least 12.5% above the last bid on every field or is refused (src/submission/mev/bids.ts:171-194), so the last bid is never the higher one, whatever the market fee does |
| 35 | `higherBid#a.maxPriorityFeePerGas > b.maxPriorityFeePerGas ? a.maxPriorityFeePerGas : b.maxPriorityFeePerGas#0` | reachable (money): a stuck transaction is replaced after the market fee fell (legacy and EIP-1559). **not reached (28-53):** it only runs on a bid replacementBid gave (txSettle.steps.replace.ts:93, 171-184), which is at least 12.5% above the last bid on every field or is refused (src/submission/mev/bids.ts:171-194), so the last bid is never the higher one, whatever the market fee does |
| 44 | `nodeErrorText#e?.info?.error?.message ?? e?.error?.message ?? e?.shortMessage ?? e?.message#3` | reachable (money): the broadcast of a replacement times out. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, a replacement's broadcast is not answered in time |
| 53 | `marketBid#feeData.maxPriorityFeePerGas ?? 0n#1` | reachable (money): the node drops the base fee between two fee reads. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, the node's base fee disappears between the two fee reads |
| 79 | `signReplacement#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 274 | `takeoverRecordFailed#err instanceof Error ? err.message : String(err)#1` | proposed unreachable: a thrown value that is not an Error: src/, ethers, better-sqlite3 and Node throw only Errors (approved in Phase 27) |
| 32 | `higherBid#if (!('gasPrice' in a) && !('gasPrice' in b))#1` | proposed unreachable: a chain has one fee market, so the two bids never mix (bids.ts, one feeMarket per settle) |
| 45 | `nodeErrorText#typeof text === 'string' && text !== '' ? text : String(err)#1` | proposed unreachable: every Error carries a message |
| 75 | `signReplacement#if (!known)#1` | proposed unreachable: every replacement raises a fee, so its hash is new (approved in Phase 27) |
| 141 | `sendReplacement#if (scope === null \|\| !scope.isActive())#0` | proposed unreachable: a replacement is sent only while this settle holds the lock (approved in Phase 27) |
| 242 | `quoteTakeover#if (c === undefined)#0` | proposed unreachable: the anti-rug gas ceilings are checked at the start (approved in Phase 27) |
| 318 | `withdrawSigned#if (gone === undefined)#0` | proposed unreachable: the removed entry was found one line before (txSettle.steps.replace.ts:315) |
| 432 | `armWaits#if (st.upgradeWait === u)#1` | proposed unreachable: the wait is replaced only by its own handler (approved in Phase 27) |
| 440 | `armWaits#if (st.yieldWait === w)#1` | proposed unreachable: the wait is replaced only by its own handler (approved in Phase 27) |

### src/submission/txSettle.steps.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 20 | `sameAddr#a ?? ''#1` | reachable (money): the wallet's nonce is used by a contract-creating transaction. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, the wallet's nonce is used by a transaction that creates a contract |
| 20 | `sameAddr#b ?? ''#1` | proposed unreachable: the bot's own transactions always have a recipient |
| 23 | `bidOf#sent.type === 2 \|\| (sent.maxFeePerGas != null && sent.gasPrice == null)#2` | proposed unreachable: ethers fills the fee fields of the transaction's own type |
| 24 | `bidOf#sent.maxFeePerGas ?? 0n#1` | proposed unreachable: ethers fills the fee fields of the transaction's own type |
| 24 | `bidOf#sent.maxPriorityFeePerGas ?? 0n#1` | proposed unreachable: ethers fills the fee fields of the transaction's own type |
| 26 | `bidOf#sent.gasPrice ?? 0n#1` | proposed unreachable: ethers fills the fee fields of the transaction's own type |
| 109 | `settleAlert#if (ctx.chain.displayName)#1` | proposed unreachable: every chain has a display name (approved in Phase 27) |
| 122 | `markStuck#st.hashes.at(-1) ?? st.sent.hash#1` | proposed unreachable: the list starts with the sent hash and only grows (txSettle.ts:86-120) |

### src/submission/txSettle.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 81 | `settleUnderLock#ctx.log ?? log#1` | proposed unreachable: every caller passes its log (approved in Phase 27) |
| 96 | `settleUnderLock#scope?.op ?? 'unlocked'#1` | proposed unreachable: every settle runs inside the wallet lock (approved in Phase 27) |
| 168 | `settleUnderLock#t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob#0` | proposed unreachable: the takeover's tip can always reach the needed value (fee math) (approved in Phase 27) |

### src/submission/walletNonceScan.ts

| Line | Key after the file name | Verdict |
|---:|---|---|
| 34 | `scanForWalletNonce#if (!block)#0` | reachable (money): the node does not have a block of the nonce scan. **Covered (28-53):** `modules/submission/settleGaps.test.ts`, a block of the scan is missing at the node |
