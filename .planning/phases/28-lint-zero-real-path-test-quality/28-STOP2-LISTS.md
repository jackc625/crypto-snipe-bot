# Stop 2: two lists for the operator (D-15)

Prepared by plan 28-50. Answered on 2026-12-22: see "Operator's answer" at the end. The lists below stand as they were asked.

## At a glance

- **List 1: 29 items.** Approving it closes 25 findings (AUD-TESTQ-005 to -029) as won't-fix. IN-95 needs a choice, and the 3 sample files stay unused.
- **List 2: 418 code paths, each with a reason.** Approving it leaves those 418 out of the coverage count.
- **Coverage per area, without and with approval of list 2:** buy 80.89% / 87.12%, exit 88.80% / 94.69%, anti-rug 75.26% / 87.09%, nonce 81.99% / 94.62%, submission 89.39% / 95.84%.
- **Open test findings on neither list:** AUD-TESTI-035, -036, -037 and AUD-SECRET-008 belong to Phase 29. AUD-ROOT-002, AUD-REAUDIT-003, AUD-REAUDIT-004 and AUD-SECRET-002 have no closing plan, so they are asked about together with the lists.

**What you are asked:**

1. **List 1, the won't-fix list (29 items).** Close the 25 old test notes with no further work? Which of two options for a confusing name (IN-95)? Leave three unused test samples as they are?
2. **List 2, unreachable code paths (418 items in 7 groups).** May these be left out of the coverage count? You can answer for the whole list, for a group, or by number.
3. Section 3 shows what your answer to list 2 does to the coverage of each area.

## 1. The won't-fix list (AC-25)

"Won't-fix" means the note is closed with your approval and no further change. The first 25 come from the Phase 22 review of the tests. In each case the test was already corrected, or there was nothing wrong, and the reviewer's own recommendation is to do nothing more.

| # | ID | What the note says | Why nothing more is needed |
|---:|---|---|---|
| 1 | AUD-TESTQ-005 | The helper that starts test programs checks file paths by their text only, so a link file could point somewhere else unnoticed. | This check is only a convenience before the start. The real protection of your data and `.env` runs inside the started program and works however the path is written. |
| 2 | AUD-TESTQ-006 | The first preflight test used your real settings, network and database. It now uses harmless test settings, and its name says so. | Already corrected. No test may use the real settings. |
| 3 | AUD-TESTQ-007 | The second preflight test set a setting under a wrong name, so it changed nothing. The name is now right (`ETH_WS_URL`). | Already corrected. What it checks did not change. |
| 4 | AUD-TESTQ-008 | The third preflight test had the same wrong setting name. | Already corrected, same as above. |
| 5 | AUD-TESTQ-009 | The fourth preflight test no longer sees a fully passing preflight, because the test settings refuse every network call. | A passing run would need your real settings and network. What the test must prove still holds: preflight never starts the bot. |
| 6 | AUD-TESTQ-010 | The fourth pause-command test copied the settings of the shell it ran in. It now gets its own clean settings. | Already corrected. What it checks did not change. |
| 7 | AUD-TESTQ-011 | A mainnet-copy test (saved exit state) could take its network address from the wrong setting. It now reads only the one you type in the shell. | Already corrected. The full mainnet-copy run it was waiting for is closed (AUD-TESTQ-035). |
| 8 | AUD-TESTQ-012 | The same correction in the deliberate-buy mainnet-copy test. | Same as 7. |
| 9 | AUD-TESTQ-013 | The same correction in the real-launch replay test. | Same as 7. |
| 10 | AUD-TESTQ-014 | The same correction in the capture rehearsal test. | Same as 7. |
| 11 | AUD-TESTQ-015 | The same correction in the honeypot checker test. | Same as 7. |
| 12 | AUD-TESTQ-016 | The same correction in the rug detector test. | Same as 7. |
| 13 | AUD-TESTQ-017 | The fake log used in the wallet-lock buy test lacked some functions, so the test failed on a fresh database. They were added. | Already corrected. The test was rewritten in this phase, so that version is gone. |
| 14 | AUD-TESTQ-018 | The preflight tests ran out of time on a busy machine. They now have 150 seconds. | Already corrected. Only the time limit changed. |
| 15 | AUD-TESTQ-019 | The no-double-buy test ran out of time while loading the bot. It got 30 seconds. | Already corrected. The test was rewritten in this phase, so that version is gone. |
| 16 | AUD-TESTQ-020 | Seven tests of the safety rails show up in the log of blocked actions. | They trigger the rails on purpose, to prove the rails work. |
| 17 | AUD-TESTQ-021 | The dashboard login test shows up in the network log. | It only talks to a test server on the same machine, which is allowed. |
| 18 | AUD-TESTQ-022 | The dashboard chains test shows up in the network log. | Same as 17. The test was rewritten and moved in this phase. |
| 19 | AUD-TESTQ-023 | The dashboard controls test shows up in the network log. | Same as 17. The test was rewritten and moved in this phase. |
| 20 | AUD-TESTQ-024 | The dashboard health test shows up in the network log. | Same as 17. |
| 21 | AUD-TESTQ-025 | The dashboard positions test shows up in the network log. | Same as 17. The test was rewritten and moved in this phase. |
| 22 | AUD-TESTQ-026 | The dashboard risk test shows up in the network log. | Same as 17. |
| 23 | AUD-TESTQ-027 | The dashboard trades test shows up in the network log. | Same as 17. |
| 24 | AUD-TESTQ-028 | The pause flow test shows up in the network log. | Same as 17. The test was rewritten and moved in this phase. |
| 25 | AUD-TESTQ-029 | The dashboard rug-status test shows up in the network log. | Same as 17. The test was rewritten and moved in this phase. |

**IN-95 (item 26): two different things in the tests share one name.** The tests call both the list of chains and the list of positions watched for rugs "registry". Nothing is wrong today, but a reader can mix them up.

- **Option 1, rename one:** for example `antiRugRegistry`. This changes 82 places in 47 test files and needs one extra record, because one of those places is part of a sealed proof (AUD-ANTIRUG-008).
- **Option 2, keep the names:** no change. The two stay told apart by the word in front of them.

**Three unused honeypot samples (items 27 to 29).** These files hold sample tokens for the honeypot tests. No test reads them now. Using them again needs a real token and block number from mainnet that show the behavior, which someone has to find.

| # | File in `test/fork/fixtures/honeypots/` | What it was for | What the tests use today |
|---:|---|---|---|
| 27 | `eth-v3-honeypot.json` | a token on Uniswap V3 that cannot be sold | a scam token contract the tests create themselves, in a real V3 pool |
| 28 | `eth-sell-revert.json` | a token whose sale always fails | the same kind of self-made contract |
| 29 | `eth-max-wallet.json` | a token that limits how much one wallet may hold | the same kind of self-made contract |

## 2. Unreachable code paths (AC-37)

Coverage counts every side of every choice in the code: the "yes" and the "no" side of a question, each part of an either-or, each fallback. The sides below never ran in a test, and reading the code shows that the running bot cannot get there. Approving one only leaves it out of the count. The code stays exactly as it is, safety checks included. If a test ever does reach one, the check fails and the entry must go.

105 of the 418 are paths you approved in Phase 27; they are marked. The code moved since then, so they are listed again.

**Words used:** an **intent** is the note the bot writes before it signs a buy. The **nonce** is the running number of a wallet transaction. The **wallet lock** lets only one job sign at a time. To **settle** is to wait until a sent transaction is decided. A **takeover** is a rug exit using the number of a stuck transaction, which is then **lent** to it. The **baseline** is the pool's state at the buy, which rugs are measured against. **V2** and **V3** are the two kinds of Uniswap pools.

### A. The error would have to be something other than an error object (53)

JavaScript lets code throw anything, even plain text. These places handle that. The bot, its libraries and Node only ever throw proper error objects, so the "plain text" side never runs.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 1 | advanceCheckpointFromLive, anti-rug/backfill.ts:38 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 2 | advanceCheckpointFromLive, anti-rug/backfill.ts:73 | `err instanceof Error ? err.message : String(err) [2]` (part 2) | only error objects are ever thrown here |  |
| 3 | onRugLogsUncovered, anti-rug/backfill.ts:120 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 4 | onRugLogsUncovered, anti-rug/backfill.ts:135 | `err instanceof Error ? err.message : String(err) [2]` (part 2) | only error objects are ever thrown here |  |
| 5 | backfillFailed, anti-rug/backfill.ts:308 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 6 | alertQuietly, anti-rug/detectorLog.ts:13 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 7 | probePrice, anti-rug/dryRunOutcomes.ts:116 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 8 | recordDryRunDetection, anti-rug/dryRunOutcomes.ts:186 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 9 | recordDryRunOutcomes, anti-rug/dryRunOutcomes.ts:225 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 10 | attemptAntiRugEscape, anti-rug/escape.ts:61 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 11 | logEscapeTickerFailed, anti-rug/escape.ts:174 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 12 | dispatchAntiRugExit, anti-rug/exitTrigger.ts:280 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |
| 13 | startHttpPollingAntiRug, anti-rug/httpPoll.ts:155 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 14 | noteHttpPollResult, anti-rug/httpPoll.ts:214 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 15 | onAntiRugLifecycle, anti-rug/lifecycle.ts:155 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 16 | retryRugEvent, anti-rug/rugEvents.ts:202 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 17 | logTickerFailed, anti-rug/rugEvents.ts:235 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 18 | reReadFailed, anti-rug/signals/confirmGate.steps.ts:27 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |
| 19 | reReadFailed, anti-rug/signals/confirmGate.steps.ts:46 | `err instanceof Error ? err.message : String(err) [2]` (part 2) | only error objects are ever thrown here | approved |
| 20 | blockListenerFailed, anti-rug/signals/confirmGate.ts:195 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 21 | evaluateV2MultiSignal, anti-rug/signals/evaluate.ts:132 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 22 | evaluateV3MultiSignal, anti-rug/signals/evaluate.ts:219 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 23 | evaluateV3Signals, anti-rug/signals/rules.ts:341 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 24 | subscribeRugLogs, anti-rug/subscription.ts:165 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 25 | _handleMessage, anti-rug/subscription.ts:182 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 26 | dropRugSubscription, anti-rug/subscription.ts:218 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 27 | skipBuyNoFloor, execution/buyFinality.ts:83 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 28 | emitSnipeFailClean, execution/buyFinality.ts:227 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 29 | privateLegFloor, execution/deliberateBuy.steps.ts:101 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |
| 30 | runDeliberateBuy, execution/deliberateConfirm.ts:388 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 31 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:129 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 32 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:144 | `err instanceof Error ? err.message : String(err) [2]` (part 2) | only error objects are ever thrown here |  |
| 33 | settleSnipeAfterError, execution/snipeOutcome.ts:103 | `o.err instanceof Error ? o.err.message : String(o.err)` (part 2) | only error objects are ever thrown here |  |
| 34 | takeoverAppendFailed, execution/submitBuy.ts:97 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 35 | submitBuyTx, execution/submitBuy.ts:220 | `e instanceof Error ? e.message : String(e)` (part 2) | only error objects are ever thrown here |  |
| 36 | ExitAttemptRecorder.record, exit/attemptRecorder.ts:265 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 37 | recordSell, exit/fullSell.steps.record.ts:126 | `writeErr instanceof Error ? writeErr.message : String(writeErr)` (part 2) | only error objects are ever thrown here | approved |
| 38 | exitAfterError, exit/fullSell.steps.ts:271 | `e instanceof Error ? e.message : String(e)` (part 2) | only error objects are ever thrown here | approved |
| 39 | exitAfterError, exit/fullSell.steps.ts:287 | `e instanceof Error ? e.message : String(e) [2]` (part 2) | only error objects are ever thrown here | approved |
| 40 | rearmPollOrAlert, exit/nonClosing.ts:339 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 41 | recordPartial, exit/partialSell.steps.record.ts:80 | `writeErr instanceof Error ? writeErr.message : String(writeErr)` (part 2) | only error objects are ever thrown here | approved |
| 42 | restoreHeldAfterReorg, exit/reorg.ts:160 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 43 | release, infra/concurrency/nonceAuthority.ts:210 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 44 | BloxrouteMevStrategy.settleOpenNonce, submission/mev/bloxroute.ts:221 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |
| 45 | cancelOnSigned, submission/mev/bloxrouteCancel.ts:50 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 46 | latestFeeMarket, submission/mev/gasMath.ts:205 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 47 | latestFeeMarket, submission/mev/gasMath.ts:220 | `err instanceof Error ? err.message : String(err) [2]` (part 2) | only error objects are ever thrown here |  |
| 48 | exitL1FeeWei, submission/mev/gasMath.ts:294 | `err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? err.message) : String(err)` (part 2) | only error objects are ever thrown here |  |
| 49 | startInclusionRecheck, submission/mev/inclusion.ts:115 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here |  |
| 50 | escalatePrivateSell, submission/txManager.ts:283 | `e instanceof Error ? e.message : String(e)` (part 2) | only error objects are ever thrown here |  |
| 51 | escalatePrivateBuy, submission/txManager.ts:428 | `e instanceof Error ? e.message : String(e)` (part 2) | only error objects are ever thrown here |  |
| 52 | signReplacement, submission/txSettle.steps.replace.ts:79 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |
| 53 | takeoverRecordFailed, submission/txSettle.steps.replace.ts:274 | `err instanceof Error ? err.message : String(err)` (part 2) | only error objects are ever thrown here | approved |

### B. Code that only tests use (26)

Some code exists for test helpers, or for simplified stand-ins that tests once used in place of a real connection. The running bot never gets there.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 54 | rugLogsCovered, anti-rug/backfill.ts:98 | `rugSocket(provider)?.destroyed ?? true` (part 2) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 55 | rugSocket, anti-rug/chainState.ts:226 | `typeof sp.send === 'function' && typeof sp._register === 'function' && typeof sp._wrapLog === 'function' ? ...` (part 2) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 56 | rugSubscriptionLive, anti-rug/chainState.ts:233 | `if (sub.id !== null)` (no side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 57 | rugSubscriptionLive, anti-rug/chainState.ts:233 | `rugSocket(provider)?.destroyed ?? false` (part 2) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 58 | rugSubscriptionLive, anti-rug/chainState.ts:235 | `if (typeof counter !== 'function')` (yes side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 59 | rugSubscriptionLive, anti-rug/chainState.ts:235 | `if (typeof counter !== 'function')` (no side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 60 | _resetRegistryForTesting, anti-rug/detector.ts:136 | `if (state.disconnectTimer)` (yes side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 61 | _resetRegistryForTesting, anti-rug/detector.ts:136 | `if (state.disconnectTimer)` (no side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 62 | _resetRegistryForTesting, anti-rug/detector.ts:141 | `if (state.httpPollTimer)` (yes side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 63 | _resetRegistryForTesting, anti-rug/detector.ts:141 | `if (state.httpPollTimer)` (no side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 64 | startChainAntiRugListener, anti-rug/detector.ts:422 | `if (rawWs && typeof rawWs.on === 'function')` (no side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 65 | _getPendingEscapeForTesting, anti-rug/escape.ts:188 | `pendingEscapes.get(chain)?.values() ?? []` (part 1) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 66 | _getPendingEscapeForTesting, anti-rug/escape.ts:188 | `pendingEscapes.get(chain)?.values() ?? []` (part 2) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 67 | _getPendingEscapeForTesting, anti-rug/escape.ts:189 | `if (positionKey(p.position.ref) === key)` (yes side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 68 | _getPendingEscapeForTesting, anti-rug/escape.ts:189 | `if (positionKey(p.position.ref) === key)` (no side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 69 | _getPendingV3BurnForTesting, anti-rug/eventState.ts:205 | `if (p.poolAddress === pool && (!found \|\| p.burnBlockNumber >= found.burnBlockNumber))` (no side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 70 | _getPendingV3BurnForTesting, anti-rug/eventState.ts:205 | `p.poolAddress === pool && (!found \|\| p.burnBlockNumber >= found.burnBlockNumber)` (part 3) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 71 | subscribeRugLogs, anti-rug/subscription.ts:142 | `if (!sp)` (yes side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 72 | dropRugSubscription, anti-rug/subscription.ts:205 | `if (sp && sub.id !== null)` (no side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 73 | dropRugSubscription, anti-rug/subscription.ts:213 | `if (filter && dispatcher)` (yes side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 74 | dropRugSubscription, anti-rug/subscription.ts:213 | `if (filter && dispatcher)` (no side) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 75 | dropRugSubscription, anti-rug/subscription.ts:213 | `filter && dispatcher` (part 1) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 76 | dropRugSubscription, anti-rug/subscription.ts:213 | `filter && dispatcher` (part 2) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 77 | dropRugSubscription, anti-rug/subscription.ts:218 | `err instanceof Error ? err.message : String(err)` (part 1) | a real ethers WebSocket provider always has these parts; the branch is for stand-ins in tests |  |
| 78 | _resetNonceChainsForTesting, infra/concurrency/nonceAuthority.ts:583 | `if (h.timer !== null)` (yes side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |
| 79 | _resetNonceChainsForTesting, infra/concurrency/nonceAuthority.ts:583 | `if (h.timer !== null)` (no side) | only a test hook runs this code; no bot code calls it (names ending in ForTesting) |  |

### C. Two functions nothing uses (27)

No part of the bot calls these two functions any more. Approving leaves them in place, uncounted. The other choice is to delete them.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 80 | clearExitMonitor, infra/concurrency/exitManager.ts:353 | `if (!positions \|\| !interval)` (yes side) | nothing in the bot calls this function (clearExitMonitor) |  |
| 81 | clearExitMonitor, infra/concurrency/exitManager.ts:353 | `if (!positions \|\| !interval)` (no side) | nothing in the bot calls this function (clearExitMonitor) |  |
| 82 | clearExitMonitor, infra/concurrency/exitManager.ts:353 | `!positions \|\| !interval` (part 1) | nothing in the bot calls this function (clearExitMonitor) |  |
| 83 | clearExitMonitor, infra/concurrency/exitManager.ts:353 | `!positions \|\| !interval` (part 2) | nothing in the bot calls this function (clearExitMonitor) |  |
| 84 | clearExitMonitor, infra/concurrency/exitManager.ts:356 | `if (positions.size === 0)` (yes side) | nothing in the bot calls this function (clearExitMonitor) |  |
| 85 | clearExitMonitor, infra/concurrency/exitManager.ts:356 | `if (positions.size === 0)` (no side) | nothing in the bot calls this function (clearExitMonitor) |  |
| 86 | classifyWaitError, submission/mev/bids.ts:63 | `if (isError(err, 'TRANSACTION_REPLACED'))` (yes side) | nothing in the bot calls this function (classifyWaitError) |  |
| 87 | classifyWaitError, submission/mev/bids.ts:63 | `if (isError(err, 'TRANSACTION_REPLACED'))` (no side) | nothing in the bot calls this function (classifyWaitError) |  |
| 88 | classifyWaitError, submission/mev/bids.ts:65 | `mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null` (part 1) | nothing in the bot calls this function (classifyWaitError) |  |
| 89 | classifyWaitError, submission/mev/bids.ts:65 | `mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null` (part 2) | nothing in the bot calls this function (classifyWaitError) |  |
| 90 | classifyWaitError, submission/mev/bids.ts:65 | `mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null` (part 3) | nothing in the bot calls this function (classifyWaitError) |  |
| 91 | classifyWaitError, submission/mev/bids.ts:65 | `mayBeMissing(err.hash) ?? receipt?.hash ?? mayBeMissing(err.replacement)?.hash ?? null` (part 4) | nothing in the bot calls this function (classifyWaitError) |  |
| 92 | classifyWaitError, submission/mev/bids.ts:66 | `if (err.reason === 'repriced' && receipt && hash)` (yes side) | nothing in the bot calls this function (classifyWaitError) |  |
| 93 | classifyWaitError, submission/mev/bids.ts:66 | `if (err.reason === 'repriced' && receipt && hash)` (no side) | nothing in the bot calls this function (classifyWaitError) |  |
| 94 | classifyWaitError, submission/mev/bids.ts:66 | `err.reason === 'repriced' && receipt && hash` (part 1) | nothing in the bot calls this function (classifyWaitError) |  |
| 95 | classifyWaitError, submission/mev/bids.ts:66 | `err.reason === 'repriced' && receipt && hash` (part 2) | nothing in the bot calls this function (classifyWaitError) |  |
| 96 | classifyWaitError, submission/mev/bids.ts:66 | `err.reason === 'repriced' && receipt && hash` (part 3) | nothing in the bot calls this function (classifyWaitError) |  |
| 97 | classifyWaitError, submission/mev/bids.ts:67 | `if (receipt.status === 1)` (yes side) | nothing in the bot calls this function (classifyWaitError) |  |
| 98 | classifyWaitError, submission/mev/bids.ts:67 | `if (receipt.status === 1)` (no side) | nothing in the bot calls this function (classifyWaitError) |  |
| 99 | classifyWaitError, submission/mev/bids.ts:68 | `if (receipt.status === 0)` (yes side) | nothing in the bot calls this function (classifyWaitError) |  |
| 100 | classifyWaitError, submission/mev/bids.ts:68 | `if (receipt.status === 0)` (no side) | nothing in the bot calls this function (classifyWaitError) |  |
| 101 | classifyWaitError, submission/mev/bids.ts:72 | `if (isError(err, 'CALL_EXCEPTION'))` (yes side) | nothing in the bot calls this function (classifyWaitError) |  |
| 102 | classifyWaitError, submission/mev/bids.ts:72 | `if (isError(err, 'CALL_EXCEPTION'))` (no side) | nothing in the bot calls this function (classifyWaitError) |  |
| 103 | classifyWaitError, submission/mev/bids.ts:73 | `(err as { receipt?: TransactionReceipt \| null }).receipt ?? null` (part 1) | nothing in the bot calls this function (classifyWaitError) |  |
| 104 | classifyWaitError, submission/mev/bids.ts:73 | `(err as { receipt?: TransactionReceipt \| null }).receipt ?? null` (part 2) | nothing in the bot calls this function (classifyWaitError) |  |
| 105 | classifyWaitError, submission/mev/bids.ts:74 | `receipt?.hash ?? null` (part 1) | nothing in the bot calls this function (classifyWaitError) |  |
| 106 | classifyWaitError, submission/mev/bids.ts:74 | `receipt?.hash ?? null` (part 2) | nothing in the bot calls this function (classifyWaitError) |  |

### D. Only a person editing the database could cause it (13)

The bot never deletes or changes these records in this way. It would take someone editing the database file by hand.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 107 | hydrate, anti-rug/circuitBreaker.ts:137 | `if (Array.isArray(parsed))` (no side) | only the bot writes this column, always a JSON list (circuitBreaker.ts, persistTrip) |  |
| 108 | restoreCircuitBreakers, anti-rug/circuitBreaker.ts:316 | `at === undefined \|\| !Number.isFinite(at) ? 'an unknown time' : new Date(at).toISOString()` (part 1) | the stored trip time is always a number the bot wrote (circuitBreaker.ts, persistTrip) |  |
| 109 | positionNow, anti-rug/dryRunOutcomes.ts:201 | `if (!facts)` (yes side) | the buy row is gone only if someone deletes it by hand |  |
| 110 | deliberatePublicLeg, execution/deliberateBuy.steps.publicleg.ts:98 | `intentAtPublic ? ownIntentHashes(intentAtPublic) : []` (part 2) | the intent row is gone only if someone deletes it by hand | approved |
| 111 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:107 | `if (!row)` (yes side) | the intent row is gone only if someone deletes it by hand |  |
| 112 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:139 | `getBuyIntent.get(id) ?? row` (part 2) | the intent row is gone only if someone deletes it by hand |  |
| 113 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:161 | `getBuyIntent.get(id) ?? row [2]` (part 2) | the intent row is gone only if someone deletes it by hand |  |
| 114 | signedAttempts, execution/snipeOutcome.ts:38 | `row ? ownIntentHashes(row).length : 0` (part 2) | the intent row is gone only if someone deletes it by hand |  |
| 115 | sellFinalityHandler, exit/fullSell.steps.ts:442 | `if (!later)` (yes side) | the sell row is gone only if someone deletes it by hand | approved |
| 116 | repairPartialAfterReorg, exit/partialSell.steps.ts:199 | `if (!row)` (yes side) | the partial sell's row is gone only if someone deletes it by hand | approved |
| 117 | sellRowForRemoval, exit/reorg.ts:63 | `if (!row)` (yes side) | the sell row is gone only if someone deletes it by hand |  |
| 118 | deleteRemovedSellRow, exit/reorg.ts:87 | `if (res.changes !== 1)` (yes side) | the row was read by the same repair, and only a person deletes such a row |  |
| 119 | restoreHeldAfterReorg, exit/reorg.ts:108 | `if (!row)` (yes side) | the buy row is gone only if someone deletes it by hand |  |

### E. A library, the node software or a token standard always answers this way (53)

The outside code the bot relies on (the Ethereum library, the database library, the Flashbots library, the exchange contracts) always gives an answer of the expected kind here, or fails earlier with an error that is handled and tested.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 120 | logEscapeTickerFailed, anti-rug/escape.ts:174 | `err instanceof Error ? err.message : String(err)` (part 1) | ethers' block-listener install never fails |  |
| 121 | rugEventIdOf, anti-rug/events.ts:107 | `` log.transactionHash ? log.transactionHash.toLowerCase().slice(0, 18) : `${(log.blockHash ?? 'unknown').toLo... `` (part 2) | ethers logs always carry their transaction hash (type Log) |  |
| 122 | rugEventIdOf, anti-rug/events.ts:109 | `log.blockHash ?? 'unknown'` (part 1) | ethers logs always carry their transaction hash (type Log) |  |
| 123 | rugEventIdOf, anti-rug/events.ts:109 | `log.blockHash ?? 'unknown'` (part 2) | ethers logs always carry their transaction hash (type Log) |  |
| 124 | rugEventIdOf, anti-rug/events.ts:109 | `log.index ?? '?'` (part 1) | ethers logs always carry their transaction hash (type Log) |  |
| 125 | rugEventIdOf, anti-rug/events.ts:109 | `log.index ?? '?'` (part 2) | ethers logs always carry their transaction hash (type Log) |  |
| 126 | v3PositionKey, anti-rug/eventState.ts:88 | `t[1] ?? ''` (part 2) | a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |  |
| 127 | v3PositionKey, anti-rug/eventState.ts:88 | `t[2] ?? ''` (part 2) | a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |  |
| 128 | v3PositionKey, anti-rug/eventState.ts:88 | `t[3] ?? ''` (part 2) | a pool's Burn and Collect logs always carry three indexed values (Uniswap V3 pool code) |  |
| 129 | rugEventFor, anti-rug/rugEvents.ts:34 | `mayBeMissing(logEvent.transactionHash) ?? ''` (part 2) | ethers logs always carry their transaction hash (type Log) |  |
| 130 | closeCompleteRugEvents, anti-rug/rugEvents.ts:71 | `if (p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber)` (yes side) | ethers' block-listener install never fails, and this path runs only after it did |  |
| 131 | closeCompleteRugEvents, anti-rug/rugEvents.ts:71 | `p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber` (part 2) | ethers' block-listener install never fails, and this path runs only after it did |  |
| 132 | closeCompleteRugEvents, anti-rug/rugEvents.ts:71 | `p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber` (part 3) | ethers' block-listener install never fails, and this path runs only after it did |  |
| 133 | closeCompleteRugEvents, anti-rug/rugEvents.ts:83 | `mayBeMissing(p.burnEvent.transactionHash) ?? ''` (part 2) | ethers logs always carry their transaction hash (type Log) |  |
| 134 | closeCompleteRugEvents, anti-rug/rugEvents.ts:112 | `if (ticker)` (no side) | ethers' block-listener install never fails, and this path runs only after it did |  |
| 135 | logTickerFailed, anti-rug/rugEvents.ts:235 | `err instanceof Error ? err.message : String(err)` (part 1) | ethers' block-listener install never fails |  |
| 136 | installFailed, anti-rug/signals/confirmGate.ts:151 | `if (gate.done)` (yes side) | ethers' block-listener install never fails, let alone after the listener already ran | approved |
| 137 | blockListenerFailed, anti-rug/signals/confirmGate.ts:201 | `if (blockListenerAlerted.has(alertKey))` (yes side) | ethers' block-listener install never fails, so there is no second failure to keep quiet |  |
| 138 | evaluateV2MultiSignal, anti-rug/signals/evaluate.ts:47 | `if (!destination)` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 139 | evaluateV3MultiSignal, anti-rug/signals/evaluate.ts:175 | `if (!destination)` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 140 | watcherFailed, anti-rug/signals/evaluate.ts:349 | `if (!pending \|\| pending.blockHandler !== blockHandler)` (yes side) | ethers' block-listener install never fails |  |
| 141 | watcherFailed, anti-rug/signals/evaluate.ts:349 | `if (!pending \|\| pending.blockHandler !== blockHandler)` (no side) | ethers' block-listener install never fails |  |
| 142 | watcherFailed, anti-rug/signals/evaluate.ts:349 | `!pending \|\| pending.blockHandler !== blockHandler` (part 1) | ethers' block-listener install never fails |  |
| 143 | watcherFailed, anti-rug/signals/evaluate.ts:349 | `!pending \|\| pending.blockHandler !== blockHandler` (part 2) | ethers' block-listener install never fails |  |
| 144 | evaluateRugSignals, anti-rug/signals/evaluate.ts:463 | `decodeDestination(logEvent) ?? ''` (part 2) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 145 | evaluateRugSignals, anti-rug/signals/evaluate.ts:475 | `if (topic0 === POOL_COLLECT_TOPIC)` (no side) | the subscription asks only for these four events (subscription.ts, httpPoll.ts:128) |  |
| 146 | decodeDestination, anti-rug/signals/rules.ts:78 | `if (indexed === undefined)` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 147 | decodeDestination, anti-rug/signals/rules.ts:85 | `if (indexed === undefined) [2]` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 148 | decodeDestination, anti-rug/signals/rules.ts:92 | `if (indexed === undefined) [3]` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 149 | decodeDestination, anti-rug/signals/rules.ts:95 | `if (topic0 === POOL_COLLECT_TOPIC)` (no side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 150 | decodeDestination, anti-rug/signals/rules.ts:101 | `if (indexed === undefined) [4]` (yes side) | the subscription asks only for these four events, and each always carries its indexed address (Uniswap V2 pair and V3 pool code) |  |
| 151 | publicLegFloor, execution/deliberateBuy.steps.publicleg.ts:206 | `Array.isArray(amountsOut) ? amountsOut.length : 'n/a'` (part 2) | ethers decodes getAmountsOut into an array or throws first | approved |
| 152 | aboveDust, execution/intentCommon.ts:95 | `if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)` (yes side) | decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |  |
| 153 | capBuyGasLimit, execution/submitBuy.ts:32 | `if (tx.gasLimit === undefined \|\| tx.gasLimit === null)` (yes side) | the wallet's populateTransaction always fills the gas limit (snipeV2.ts:183, snipeV3.ts:197) |  |
| 154 | recordSell, exit/fullSell.steps.record.ts:117 | `if (ins?.lastInsertRowid !== undefined)` (no side) | better-sqlite3 always returns lastInsertRowid for an insert | approved |
| 155 | recordSell, exit/fullSell.steps.record.ts:135 | `sellRowid === undefined ? null : Number(sellRowid)` (part 1) | better-sqlite3 always returns lastInsertRowid for an insert | approved |
| 156 | recordPartial, exit/partialSell.steps.record.ts:71 | `if (ins?.lastInsertRowid !== undefined)` (yes side) | better-sqlite3 always returns lastInsertRowid for an insert | approved |
| 157 | recordPartial, exit/partialSell.steps.record.ts:71 | `if (ins?.lastInsertRowid !== undefined)` (no side) | better-sqlite3 always returns lastInsertRowid for an insert | approved |
| 158 | repairPartialAfterReorg, exit/partialSell.steps.ts:184 | `if (r)` (no side) | ethers' 250 ms request cache returns the receipt that was just read | approved |
| 159 | repairPartialAfterReorg, exit/partialSell.steps.ts:191 | `r?.blockNumber ?? null` (part 2) | ethers' 250 ms request cache returns the receipt that was just read | approved |
| 160 | readPositionDecimals, exit/positionMemory.ts:86 | `if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)` (yes side) | decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |  |
| 161 | readProbeDecimals, exit/positionMemory.ts:122 | `if (!Number.isInteger(decimals) \|\| decimals < 0 \|\| decimals > 255)` (yes side) | decimals() is read as uint8, so the answer is always 0 to 255 (src/infra/abis.ts:32) |  |
| 162 | freshNonce, submission/mev/bids.ts:227 | `if (typeof raw.send !== 'function')` (yes side) | the bot's provider always has send (type JsonRpcProvider) |  |
| 163 | cancelOutcome, submission/mev/bloxroute.steps.ts:416 | `if (settled.hash.toLowerCase() === last.hash.toLowerCase()) [2]` (no side) | a zero-value transfer to the own wallet cannot revert | approved |
| 164 | signedTxOf, submission/mev/flashbots.steps.ts:158 | `if (tx === undefined)` (yes side) | the Flashbots library signs exactly the one transaction it is given |  |
| 165 | acceptSentBundle, submission/mev/flashbots.steps.ts:373 | `if (first === undefined \|\| !realHash)` (yes side) | the Flashbots library computes each hash itself from the signed bytes | approved |
| 166 | acceptSentBundle, submission/mev/flashbots.steps.ts:376 | `mayBeMissing(first.nonce) ?? a.nonce` (part 2) | the Flashbots library always reads the nonce from the signed transaction | approved |
| 167 | argText, submission/receiptDecoder.ts:32 | `if (value === undefined \|\| value === null)` (yes side) | ethers decodes these log values with a fixed signature, so they are present and text |  |
| 168 | argLower, submission/receiptDecoder.ts:38 | `if (typeof value !== 'string')` (yes side) | ethers decodes these log values with a fixed signature, so they are present and text |  |
| 169 | bidOf, submission/txSettle.steps.ts:23 | `sent.type === 2 \|\| (sent.maxFeePerGas != null && sent.gasPrice == null)` (part 3) | ethers fills the fee fields of the transaction's own type |  |
| 170 | bidOf, submission/txSettle.steps.ts:24 | `sent.maxFeePerGas ?? 0n` (part 2) | ethers fills the fee fields of the transaction's own type |  |
| 171 | bidOf, submission/txSettle.steps.ts:24 | `sent.maxPriorityFeePerGas ?? 0n` (part 2) | ethers fills the fee fields of the transaction's own type |  |
| 172 | bidOf, submission/txSettle.steps.ts:26 | `sent.gasPrice ?? 0n` (part 2) | ethers fills the fee fields of the transaction's own type |  |

### F. The steps always happen in an order that rules it out (120)

An earlier step in the same piece of work already checked or set this, and nothing can happen in between. The second check is a safety net.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 173 | onRugLogsUncovered, anti-rug/backfill.ts:135 | `err instanceof Error ? err.message : String(err) [2]` (part 1) | the re-subscription catches every node error itself (subscription.ts:156-171, 206-209) |  |
| 174 | runBackfill, anti-rug/backfill.ts:229 | `stored ?? lastSeen` (part 2) | the start block comes from the stored checkpoint, so that checkpoint exists here (backfill.ts:190) |  |
| 175 | runBackfill, anti-rug/backfill.ts:286 | `stored ?? lastSeen [2]` (part 2) | the start block comes from the stored checkpoint, so that checkpoint exists here (backfill.ts:190) |  |
| 176 | antiRugHealth, anti-rug/chainState.ts:158 | `if (!state)` (yes side) | the state is created before the health reader is registered (detector.ts:375, httpPoll.ts:49) |  |
| 177 | rugSubscriptionLive, anti-rug/chainState.ts:232 | `if (!sub \|\| state.subscribedOn !== provider \|\| !state.activeFilter)` (yes side) | the caller checked the same fields one step before (chainState.ts:173) |  |
| 178 | incrementCircuitBreaker, anti-rug/circuitBreaker.ts:222 | `trippedAtMs.get(chain) ?? now` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 179 | getCircuitBreakerTrip, anti-rug/circuitBreaker.ts:287 | `trippedAtMs.get(chainName) ?? null` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 180 | getCircuitBreakerTrip, anti-rug/circuitBreaker.ts:287 | `recentTriggerEvents.get(chainName) ?? []` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 181 | restoreCircuitBreakers, anti-rug/circuitBreaker.ts:317 | `recentTriggerEvents.get(chain) ?? []` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 182 | restoreCircuitBreakers, anti-rug/circuitBreaker.ts:319 | `at ?? null` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 183 | restoreCircuitBreakers, anti-rug/circuitBreaker.ts:327 | `at ?? null [2]` (part 2) | a trip's time and events are stored together with the trip in the same step (circuitBreaker.ts:131-145, 226-232) |  |
| 184 | alertQuietly, anti-rug/detectorLog.ts:13 | `err instanceof Error ? err.message : String(err)` (part 1) | the alert sender catches its own failures (src/infra/notifier.ts:121-203) |  |
| 185 | dispatchEvent, anti-rug/dispatch.ts:73 | `if (!perChain)` (yes side) | logs arrive only after a first registration, and the chain's map is never removed (detector.ts:247) |  |
| 186 | onEscapeBlock, anti-rug/escape.ts:107 | `if (!perChain)` (yes side) | the block listener is removed in the same step the last pending escape goes (registry.ts:199-206) |  |
| 187 | onEscapeBlock, anti-rug/escape.ts:113 | `if (!isRegistered(position))` (yes side) | closing a position removes its pending escape in the same step (registry.ts:236) |  |
| 188 | release, anti-rug/eventState.ts:129 | `if (ev.status === 'unsafe')` (no side) | only an evaluation that took the event gives it back (evaluate.ts:149, 233) |  |
| 189 | releaseGateHold, anti-rug/eventState.ts:182 | `if (!perChain)` (yes side) | each gate is released once, by the one path that ends it (confirmGate.ts:66, 83, 153) |  |
| 190 | startHttpPollingAntiRug, anti-rug/httpPoll.ts:49 | `if (!state)` (yes side) | the caller creates the state first (detector.ts:336-362) |  |
| 191 | startHttpPollingAntiRug, anti-rug/httpPoll.ts:148 | `persistedCheckpoint(chainName) ?? 0` (part 2) | the poller stores a checkpoint before its first poll (httpPoll.ts:73-85) |  |
| 192 | noteHttpPollResult, anti-rug/httpPoll.ts:214 | `err instanceof Error ? err.message : String(err)` (part 1) | every step inside catches its own errors (httpPoll.ts:186-211) |  |
| 193 | retryRugEvent, anti-rug/rugEvents.ts:202 | `err instanceof Error ? err.message : String(err)` (part 1) | the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |  |
| 194 | retryRugEvent, anti-rug/rugEvents.ts:207 | `if (ev.status === 'open')` (yes side) | the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |  |
| 195 | retryRugEvent, anti-rug/rugEvents.ts:207 | `if (ev.status === 'open')` (no side) | the evaluators catch every error and answer 'unknown', so a retry never throws (evaluate.ts:131, 218) |  |
| 196 | v3Signal3ReferenceAmount, anti-rug/signals/rules.ts:208 | `heldRaw > 0n ? 1n : 0n` (part 2) | a held amount of 0 is handled just before (rules.ts:309) |  |
| 197 | dropRugSubscription, anti-rug/subscription.ts:202 | `if (!sub)` (yes side) | a provider is marked subscribed only together with its subscription (subscription.ts:99-102) |  |
| 198 | startClosedRecordWriter, execution/closedRecords.ts:28 | `if (closedWriters.has(row.id))` (yes side) | a closed intent gets one writer: at boot for old ones (closedRecords.ts:84), at its close for this process's own (intentArm.ts:403) |  |
| 199 | deliberatePublicLeg, execution/deliberateBuy.steps.publicleg.ts:97 | `run.intentId !== null ? getBuyIntent.get(run.intentId) : undefined` (part 2) | the public leg runs only after the private leg set the intent id (deliberateBuy.ts:143) | approved |
| 200 | intentHook, execution/deliberateBuy.steps.ts:119 | `if (id === null)` (yes side) | the intent row is written inside the lock before the first signature (deliberateBuy.steps.ts:170) | approved |
| 201 | settleDeliberateIntent, execution/deliberateExecute.ts:85 | `if (!row \|\| !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state))` (yes side) | nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |  |
| 202 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:114 | `if (unresolved)` (no side) | nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |  |
| 203 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:142 | `if (!unresolved)` (yes side) | nothing resolves a deliberate buy's intent before this point: its watcher starts only here (deliberateExecute.ts:91-165) |  |
| 204 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:157 | `trade?.tx_hash ?? null` (part 2) | the recovered trade row was written with its hash a moment before (intentArm.ts:101) |  |
| 205 | deliberateOutcomeAfterError, execution/deliberateExecute.ts:162 | `own.at(-1)?.hash ?? null` (part 2) | this answer comes only for a signed intent, which has at least one hash (buyIntents.ts:151) |  |
| 206 | decideIntent, execution/intents.ts:75 | `hashes.at(-1)?.hash ?? null` (part 2) | the buy's own hash is always stored before any takeover or cancel hash | approved |
| 207 | decideIntent, execution/intents.ts:76 | `lastHash ?? 'unconfirmed'` (part 2) | the buy's own hash is always stored before any takeover or cancel hash | approved |
| 208 | watchIntent, execution/intents.ts:152 | `if (watchedIntents.has(id))` (yes side) | each intent is handed to the watcher once: from the boot list, or by its own buy's outcome (intents.ts:148, snipeOutcome.ts:130-140, deliberateExecute.ts) |  |
| 209 | decideExitAttempt, exit/attempts.ts:115 | `if (last === undefined)` (yes side) | each own nonce either returned or added its outcome in the loop above (attempts.ts:82-110) |  |
| 210 | watchExitAttempt, exit/attempts.ts:128 | `if (watchedExitAttempts.has(id))` (yes side) | each attempt is handed to the watcher once: at the boot or at the end of its own exit (attempts.ts:193, fullSell.ts:378, partialSell.ts:107) |  |
| 211 | trailingMaxChecked, exit/config.ts:50 | `if (problem !== null)` (yes side) | the boot's settings check refuses the same pair first (src/config/schema/rules.ts:97) |  |
| 212 | privateSellMinOut, exit/fullSell.steps.approval.ts:63 | `if (run.routineFloor === null)` (yes side) | a routine sell takes its floor before it is built, or ends (fullSell.ts:341) | approved |
| 213 | sellPrivately, exit/fullSell.steps.private.ts:130 | `missed.lastTargetPlannedAt ?? Date.now()` (part 2) | the last target block and its planned time are always set together | approved |
| 214 | sellFinalityHandler, exit/fullSell.steps.ts:403 | `run.sellDeadlineSec ?? Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC` (part 2) | the sell deadline is always set before the finality handler can run | approved |
| 215 | executeFullSell, exit/fullSell.ts:140 | `sellLockHolder(ctx.chain.name, tokenAddress) ?? 'another'` (part 2) | the sell lock was found held in the same step, so it has a holder (fullSell.ts:113-140) |  |
| 216 | executeFullSell, exit/fullSell.ts:178 | `if (report && report.sold === null)` (yes side) | every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |  |
| 217 | executeFullSell, exit/fullSell.ts:178 | `report.reason ?? 'not sold (see the log)'` (part 1) | every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |  |
| 218 | executeFullSell, exit/fullSell.ts:178 | `report.reason ?? 'not sold (see the log)'` (part 2) | every way to end unsold goes through nonClosing, which fills the report (fullSell.steps.ts:78-83) |  |
| 219 | nonClosingAlertText, exit/nonClosing.ts:77 | `switch (why)` (part 6) | this outcome never counts as a failure, and only counted ones get this text (fullSell.steps.record.ts:227) |  |
| 220 | nonClosingAlertText, exit/nonClosing.ts:77 | `switch (why)` (part 8) | this outcome never counts as a failure, and only counted ones get this text (fullSell.steps.ts:226) |  |
| 221 | recordPartial, exit/partialSell.steps.record.ts:93 | `if (!monitorClosed(state))` (no side) | nothing can close the monitor while the partial sell holds the sell lock | approved |
| 222 | partialSellAllowed, exit/partialSell.steps.sell.ts:24 | `if (monitorClosed(state))` (yes side) | the poll checks for a closed monitor in the same step before it | approved |
| 223 | floorAndApprove, exit/partialSell.steps.sell.ts:109 | `if (dex.dexType === 'v2')` (no side) | a DEX is V2 or V3 (type DexConfig), and V3 without a fee tier is refused earlier | approved |
| 224 | submitPartial, exit/partialSell.steps.sell.ts:199 | `if (takeover !== null)` (yes side) | a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line | approved |
| 225 | submitPartial, exit/partialSell.steps.sell.ts:203 | `takeover !== null ? 'antirug-sell' : 'sell'` (part 1) | a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line | approved |
| 226 | submitPartial, exit/partialSell.steps.sell.ts:204 | `takeover !== null ? { takeover: takeoverInput(takeover, tokenAddress) } : {}` (part 1) | a partial sell holds a lent nonce only once promoted, and a promoted one returns before this line | approved |
| 227 | repairPartialAfterReorg, exit/partialSell.steps.ts:166 | `run.partialDeadlineSec ?? Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC` (part 2) | the partial sell's deadline is always set before a reorg repair can run | approved |
| 228 | repairPartialAfterReorg, exit/partialSell.steps.ts:201 | `if (run.partialRec?.id != null)` (no side) | the attempt row is always written before the first send | approved |
| 229 | executePartialSell, exit/partialSell.ts:96 | `if (partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec.owns(h)))` (yes side) | this takeover error is thrown only by approvals, which end before the partial attempt exists | approved |
| 230 | executePartialSell, exit/partialSell.ts:96 | `partialRec !== null && e.outcome.cancelledHashes.some((h) => partialRec.owns(h))` (part 2) | this takeover error is thrown only by approvals, which end before the partial attempt exists | approved |
| 231 | pollExitStrategy, exit/pollStrategy.ts:172 | `if (monitorClosed(state))` (yes side) | every close stops the poll in the same step | approved |
| 232 | pollExitStrategy, exit/pollStrategy.ts:174 | `if (state.probeAmountRaw === undefined)` (yes side) | every monitor gets a probe amount before its first poll | approved |
| 233 | pollExitStrategy, exit/pollStrategy.ts:176 | `state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount)` (part 2) | every monitor gets a probe amount before its first poll | approved |
| 234 | sellRowForRemoval, exit/reorg.ts:67 | `row ?? null` (part 1) | runs only after one of the three refusals above, none of which can happen |  |
| 235 | sellRowForRemoval, exit/reorg.ts:67 | `row ?? null` (part 2) | runs only after one of the three refusals above, none of which can happen |  |
| 236 | restoreHeldAfterReorg, exit/reorg.ts:115 | `row.pool_type ?? 'v2'` (part 2) | trades.pool_type has the default 'v2' and is always written (src/infra/db/dbSchema.steps.ts:76) |  |
| 237 | settleExitSend, exit/sellTx.ts:249 | `switch (outcome.kind)` (part 6) | this settle is given no earlier hashes, the only way to lose such a race (sellTx.ts:281) |  |
| 238 | ExitWorker.drain, exit/worker.ts:215 | `if (next === undefined)` (yes side) | the loop condition just found the queue not empty (worker.ts:213) |  |
| 239 | ExitWorker.drain, exit/worker.ts:266 | `if (this.queue.length > 0)` (yes side) | the loop ends only on an empty queue, and nothing waits before this line (worker.ts:213-262) |  |
| 240 | dispose, infra/concurrency/exitManager.ts:233 | `if (i < 0)` (yes side) | one exit per token waits at a time (the sell lock), so the list holds only its own wait |  |
| 241 | dispose, infra/concurrency/exitManager.ts:235 | `if (current.length === 0)` (no side) | one exit per token waits at a time (the sell lock), so the list holds only its own wait |  |
| 242 | markAntiRugAttempt, infra/concurrency/exitManager.ts:243 | `if (entry)` (no side) | the exit that calls this holds the sell lock (fullSell.steps.private.ts:42-49) |  |
| 243 | rebindExitMonitor, infra/concurrency/exitManager.ts:341 | `if (previous && previous !== interval)` (yes side) | the trade id was created in the same step, so no monitor exists under it yet (intentArm.ts:109-119) |  |
| 244 | rebindExitMonitor, infra/concurrency/exitManager.ts:341 | `previous && previous !== interval` (part 2) | the trade id was created in the same step, so no monitor exists under it yet (intentArm.ts:109-119) |  |
| 245 | finish, infra/concurrency/nonceAuthority.ts:122 | `if (t.finished)` (yes side) | each exit run finishes its ticket once (fullSell.ts:185, 216, 264; partialSell.ts:111) |  |
| 246 | promote, infra/concurrency/nonceAuthority.ts:133 | `if (!lock)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 247 | release, infra/concurrency/nonceAuthority.ts:203 | `if (!lock \|\| lock.holder !== holder)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 248 | holdForRun, infra/concurrency/nonceAuthority.ts:247 | `run.priorityAt ?? Date.now()` (part 2) | a priority request sets this time before it gets the lock (nonceAuthority.ts:469) |  |
| 249 | endRunHold, infra/concurrency/nonceAuthority.ts:285 | `if (!lock)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 250 | endRunHold, infra/concurrency/nonceAuthority.ts:289 | `if (h === undefined)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 251 | endRunHold, infra/concurrency/nonceAuthority.ts:291 | `if (h.timer !== null)` (no side) | a hold always gets its timer when it is created (nonceAuthority.ts:254) |  |
| 252 | finishTakerTurn, infra/concurrency/nonceAuthority.ts:315 | `if (!lock \|\| lock.holder !== taker \|\| g === null)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 253 | lendToPriorityFor, infra/concurrency/nonceAuthority.ts:359 | `if (!lock \|\| lock.holder !== holder \|\| !holder.active)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 254 | lendToPriorityFor, infra/concurrency/nonceAuthority.ts:366 | `lock.priority.map((q) => q.op).join(', ') \|\| 'none'` (part 2) | the settle found an eligible waiter in the same step (txSettle.ts:161-164) |  |
| 255 | settle, infra/concurrency/nonceAuthority.ts:379 | `if (g.result === null)` (no side) | each takeover path settles the lent nonce once and then drops it (flashbots.ts:107-136, bloxroute.ts:120-138, passthrough.ts:127) |  |
| 256 | stepAsideFor, infra/concurrency/nonceAuthority.ts:399 | `if (!lock \|\| lock.holder !== holder \|\| !holder.active \|\| holder.lane !== 'routine')` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 257 | currentNonceLockScope, infra/concurrency/nonceAuthority.ts:525 | `holder === undefined ? undefined : heldTokens.get(holder)` (part 1) | every caller runs inside the wallet lock it asks about (the signing census checks this) |  |
| 258 | currentNonceLockScope, infra/concurrency/nonceAuthority.ts:526 | `if (!holder \|\| !holder.active \|\| token === undefined)` (yes side) | every caller runs inside the wallet lock it asks about (the signing census checks this) |  |
| 259 | yieldRequested, infra/concurrency/nonceAuthority.ts:532 | `if (!holder.active)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 260 | whenYieldRequested, infra/concurrency/nonceAuthority.ts:540 | `if (!lock \|\| lock.holder !== holder)` (yes side) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 261 | priorityWaiterOps, infra/concurrency/nonceAuthority.ts:546 | `lock === undefined \|\| lock.holder !== holder ? [] : lock.priority.map((w) => w.op)` (part 1) | checks that the caller still holds the lock; every caller is the holder at that moment (nonceAuthority.ts, one synchronous step) |  |
| 262 | promotedOp, infra/concurrency/nonceLockQueue.ts:33 | `` op.startsWith('antirug.') ? op : `antirug.${op}` `` (part 2) | only exit.sell and exit.approve tickets are ever promoted (src/exit/sellPolicy.ts:58-68) |  |
| 263 | end, infra/concurrency/nonceLockQueue.ts:164 | `if (w.timer !== null)` (no side) | only the lending holder waits without a timer, and nothing can end its wait (nonceAuthority.ts:321, no signal) |  |
| 264 | armTimer, infra/concurrency/nonceLockQueue.ts:179 | `if (w.state !== 'queued')` (yes side) | leaving the queue clears the timer and the abort listener in the same step |  |
| 265 | onAbort, infra/concurrency/nonceLockQueue.ts:214 | `if (w.state !== 'queued')` (yes side) | leaving the queue clears the timer and the abort listener in the same step |  |
| 266 | enqueue, infra/concurrency/nonceLockQueue.ts:231 | `if (ticket?.promoted && lane === 'routine')` (yes side) | a promoted ticket always asks in the priority lane (nonceAuthority.ts:448-449) |  |
| 267 | openBloxrouteRun, submission/mev/bloxroute.steps.ts:112 | `applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n` (part 2) | the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) | approved |
| 268 | takeoverGasPrice, submission/mev/bloxroute.steps.ts:147 | `if (r.kind === 'bid')` (no side) | a lender lends only after the same fee check passed with the same limits | approved |
| 269 | relaySignedTx, submission/mev/bloxroute.steps.ts:330 | `if (run.relayed.at(-1)?.hash === signedTxHash)` (no side) | this attempt's hash is always the last relayed one here | approved |
| 270 | cancelOpenNonce, submission/mev/bloxroute.steps.ts:356 | `currentNonceLockScope(chain.name, wallet.address)?.op ?? 'unlocked'` (part 2) | the cancel runs only inside the wallet lock | approved |
| 271 | BloxrouteMevStrategy.constructor, submission/mev/bloxroute.ts:43 | `mevConfig.endpoint \|\| 'https://api.blxrbdn.com'` (part 2) | the chain template always sets the endpoint (src/chain/templates.ts:108) |  |
| 272 | BloxrouteMevStrategy.settleOpenNonce, submission/mev/bloxroute.ts:223 | `if (scope === null)` (yes side) | a bloXroute send ends only inside the wallet lock | approved |
| 273 | openFlashbotsRun, submission/mev/flashbots.steps.ts:123 | `applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n` (part 2) | the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) | approved |
| 274 | computePublicExitReserveWei, submission/mev/gasMath.ts:402 | `applyGasMultiplier(baseFeeWei, SELL_GAS_BASEFEE_BUFFER) ?? baseFeeWei` (part 2) | the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) |  |
| 275 | computePublicExitReserveWei, submission/mev/gasMath.ts:407 | `applyGasMultiplier(l1FeeWei, SELL_GAS_BASEFEE_BUFFER) ?? l1FeeWei` (part 2) | the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) |  |
| 276 | run, submission/mev/inclusion.ts:61 | `if (!mayBeMissing(base))` (yes side) | the loop above ends only with a receipt found (inclusion.ts:47-60) |  |
| 277 | PassthroughMevStrategy.sendTransaction, submission/mev/passthrough.ts:105 | `applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n` (part 2) | the gas multiplier answers null only for a missing fee, and the base fee is always there (gasMath.ts, applyGasMultiplier) | approved |
| 278 | lostRace, submission/mev/reconciliation.steps.attempt.ts:256 | `if (run.lostRaceResigned)` (yes side) | a lost race drops the takeover, so a second one cannot happen | approved |
| 279 | exhaustedError, submission/mev/reconciliation.steps.attempt.ts:359 | `if (cfg.maxRetries < 0)` (no side) | the last attempt always returns or throws inside the loop, so only a budget of 0 gets here (reconciliation.ts:271-281) |  |
| 280 | stepAsideOrEnd, submission/mev/reconciliation.steps.ts:174 | `if (broadcast && broadcast.signedTxHash === hash)` (no side) | the hash was written to the handle a moment before | approved |
| 281 | takeoverBidOrThrow, submission/mev/takeoverBid.ts:18 | `if (r.kind === 'bid')` (no side) | a lender lends only after the same fee check passed with the same limits |  |
| 282 | approvePrivatelyLocked, submission/privateApproval.ts:136 | `if (currentNonceLockScope(ctx.chain.name, ctx.wallet.address) === null)` (yes side) | every caller holds the wallet lock (sellTx.ts:381, privateApproval.ts:267) |  |
| 283 | sendOneApproval, submission/privateApproval.ts:224 | `switch (outcome.kind)` (part 5) | this settle is given no upgrade signal and no earlier hashes, so no other outcome exists |  |
| 284 | higherBid, submission/txSettle.steps.replace.ts:32 | `if (!('gasPrice' in a) && !('gasPrice' in b))` (no side) | a chain has one fee market, so the two bids never mix (bids.ts, one feeMarket per settle) |  |
| 285 | signReplacement, submission/txSettle.steps.replace.ts:75 | `if (!known)` (no side) | every replacement raises a fee, so its hash is new | approved |
| 286 | sendReplacement, submission/txSettle.steps.replace.ts:141 | `if (scope === null \|\| !scope.isActive())` (yes side) | a replacement is sent only while this settle holds the lock | approved |
| 287 | quoteTakeover, submission/txSettle.steps.replace.ts:242 | `if (c === undefined)` (yes side) | the anti-rug gas ceilings are checked at the start | approved |
| 288 | withdrawSigned, submission/txSettle.steps.replace.ts:318 | `if (gone === undefined)` (yes side) | the removed entry was found one line before (txSettle.steps.replace.ts:315) |  |
| 289 | armWaits, submission/txSettle.steps.replace.ts:432 | `if (st.upgradeWait === u)` (no side) | the wait is replaced only by its own handler | approved |
| 290 | armWaits, submission/txSettle.steps.replace.ts:440 | `if (st.yieldWait === w)` (no side) | the wait is replaced only by its own handler | approved |
| 291 | markStuck, submission/txSettle.steps.ts:122 | `st.hashes.at(-1) ?? st.sent.hash` (part 2) | the list starts with the sent hash and only grows (txSettle.ts:86-120) |  |
| 292 | settleUnderLock, submission/txSettle.ts:96 | `scope?.op ?? 'unlocked'` (part 2) | every settle runs inside the wallet lock | approved |

### G. The bot always hands over this value (126)

The code has a fallback for a missing value, but every place in the bot that comes here passes the value. The fallback is a safety net.

| # | Function | Code | Why the bot never gets there | Phase 27 |
|---:|---|---|---|---|
| 293 | rugLogsCovered, anti-rug/backfill.ts:95 | `owner?.current ?? null` (part 2) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 294 | gapClosed, anti-rug/backfill.ts:184 | `ctx.wsOwner?.reconnecting ?? false` (part 2) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 295 | antiRugHealth, anti-rug/chainState.ts:169 | `ctx.wsOwner ?? null` (part 2) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 296 | fullyEvaluatedThrough, anti-rug/checkpoints.ts:123 | `if (p.eventBlock !== undefined)` (no side) | an escape always starts from a log, which has a block number (evaluate.ts, confirmGate.ts:132) |  |
| 297 | registerAntiRugPosition, anti-rug/detector.ts:209 | `memoryBaseline ? { ...memoryBaseline, tradeId: 0 } : null` (part 2) | an intent position is registered only with a baseline in hand (intentArm.ts:278) |  |
| 298 | startChainAntiRugListener, anti-rug/detector.ts:374 | `ctx.wsOwner ?? null` (part 2) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 299 | startChainAntiRugListener, anti-rug/detector.ts:376 | `if (owner)` (no side) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 300 | firedSignals, anti-rug/dryRunOutcomes.ts:88 | `if (s.destination)` (no side) | an unsafe verdict always has a destination address (rules.ts:72-105) |  |
| 301 | firedSignals, anti-rug/dryRunOutcomes.ts:90 | `` s.allowlistHit === 'unsafe' ? 'destination-not-allowlisted' : `destination-${s.allowlistHit}` `` (part 2) | an unsafe V2 verdict means the destination is not on the allowlist (rules.ts:155-175) |  |
| 302 | holdForGate, anti-rug/eventState.ts:171 | `if (eventBlock === undefined)` (yes side) | a gate always gets the block number of its log (evaluate.ts:113-122, 200-209) |  |
| 303 | formatReasonDetail, anti-rug/exitTrigger.steps.ts:31 | `signals.sellSimSlippagePct ?? signals.v2ReservePctBelow ?? 'n/a'` (part 3) | an unsafe verdict carries the V2 or the V3 loss percentage (rules.ts:169, 285) |  |
| 304 | onAntiRugLifecycle, anti-rug/lifecycle.ts:162 | `if (event.lastPongAt !== undefined)` (no side) | every heartbeat carries its last answer time (src/infra/providers/wsHealth.ts:81) |  |
| 305 | rebindAntiRugPosition, anti-rug/registry.ts:275 | `if (tradeId !== null)` (no side) | the only caller passes a trade id (intentArm.ts:292) |  |
| 306 | evaluateV2MultiSignal, anti-rug/signals/evaluate.ts:92 | `sig.lockerName ?? ''` (part 2) | every allowlist entry has a name (src/anti-rug/allowlist.ts:72-76) |  |
| 307 | evaluateV3MultiSignal, anti-rug/signals/evaluate.ts:232 | `if (event)` (no side) | the only callers pass the event (src/anti-rug/dispatch.ts, evaluate.ts:457-476) |  |
| 308 | evaluateV2Signals, anti-rug/signals/rules.ts:124 | `if (!position.baseline.v2LpTotalSupply \|\| !position.baseline.v2Token0Reserve)` (yes side) | a V2 baseline is stored with its supply and reserve or not at all (src/anti-rug/lpBaseline.ts:131-140) |  |
| 309 | evaluateV3Signals, anti-rug/signals/rules.ts:246 | `if (!position.baseline.v3ActiveLiquidity)` (yes side) | a V3 baseline is stored with its liquidity or not at all (src/anti-rug/lpBaseline.ts:149-155) |  |
| 310 | evaluateV3Signals, anti-rug/signals/rules.ts:289 | `if (v3Dex.dexType !== 'v3')` (yes side) | a V3 position is registered with its V3 DEX (detector.ts:241) |  |
| 311 | evaluateV3Signals, anti-rug/signals/rules.ts:314 | `position.feeTier ?? position.baseline.v3FeeTier ?? 3000` (part 3) | a V3 baseline always stores the fee tier (src/anti-rug/lpBaseline.ts:149-155) |  |
| 312 | refreshRugLogSubscription, anti-rug/subscription.ts:104 | `ctx.wsOwner ?? null` (part 2) | a chain with a WebSocket always has its connection owner (src/chain/context.ts:16-30) |  |
| 313 | enforceEntryExitAffordability, execution/affordabilityGate.ts:95 | `result.reason ?? 'unaffordable'` (part 2) | the affordability check always names a reason when it refuses (src/risk/affordability.ts:214-252) | approved |
| 314 | approveAtBuy, execution/armPosition.ts:122 | `if (result.kind === 'sent-public')` (yes side) | approve-at-buy never passes publicSettle 'caller', the only way to get 'sent-public' (src/execution/armPosition.ts:121, src/submission/privateApproval.ts:222) |  |
| 315 | writeLandedBuy, execution/buyRecord.ts:56 | `intentId !== null ? insertTradeAndLinkIntent(intentId, row, also) : insertTradeInTransaction(row, also)` (part 2) | every caller passes the intent id its own in-lock insert returned (src/execution/snipeV2.steps.ts:277, snipeV3.steps.ts:340, deliberateRecord.ts:33) |  |
| 316 | reportBuyPreempted, execution/buyState.ts:211 | `cause.takeoverHash ?? null` (part 2) | every 'nonce-takeover' error carries the takeover hash (bloxroute.steps.ts:441, passthrough.steps.ts:239, deliberateBuy.steps.publicleg.ts:323) |  |
| 317 | holdWhileBuyCanLand, execution/buyState.ts:240 | `if (row.nonce === null)` (yes side) | a signed intent always has a nonce: the only writer of 'signed' sets both (src/infra/db/buyIntents.ts:151) |  |
| 318 | closedRecordsFromChain, execution/closedRecords.ts:100 | `row.resolution_reason ?? ''` (part 2) | the rows are selected by resolution_reason LIKE 'closed-before-row:%', so it is never null (src/infra/db/buyIntents.ts:261) |  |
| 319 | closedRecordsFromChain, execution/closedRecords.ts:122 | `row.pool_type ?? 'v2'` (part 2) | every intent insert stores the pool type (submitBuy.ts:164, deliberateBuy.steps.ts:175) |  |
| 320 | deliberatePublicLeg, execution/deliberateBuy.steps.publicleg.ts:73 | `reCheck.reason ?? 'unaffordable'` (part 2) | the affordability check always names a reason when it refuses (src/risk/affordability.ts:214-252) | approved |
| 321 | deliberatePublicLeg, execution/deliberateBuy.steps.publicleg.ts:160 | `if (pubTradeId !== null)` (no side) | recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) | approved |
| 322 | deliberatePublicLeg, execution/deliberateBuy.steps.publicleg.ts:165 | `mayBeMissing(mined.receipt) ?? null` (part 2) | a mined settle answer always carries its receipt (type SettleOutcome, src/submission/settleTakeover.ts:144) | approved |
| 323 | publicLegFloor, execution/deliberateBuy.steps.publicleg.ts:228 | `err instanceof FloorRefused ? err.code : 'quote-zero'` (part 2) | the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) | approved |
| 324 | publicLegLanded, execution/deliberateBuy.steps.publicleg.ts:375 | `if (settledBuy.kind !== 'mined')` (yes side) | the deliberate public leg passes no upgrade signal, so only 'mined' is left here (deliberateBuy.steps.publicleg.ts:290-375) | approved |
| 325 | reconcilePrivateLeg, execution/deliberateBuy.steps.ts:210 | `recon.hash ?? priv.lastSignedHash` (part 2) | an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) | approved |
| 326 | reconcilePrivateLeg, execution/deliberateBuy.steps.ts:223 | `if (lateTradeId !== null)` (no side) | recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) | approved |
| 327 | reconcilePrivateLeg, execution/deliberateBuy.steps.ts:228 | `recon.receipt ?? null` (part 2) | an 'included' answer always carries its receipt (src/submission/mev/inclusion.ts:193) | approved |
| 328 | deliberateBuyBody, execution/deliberateBuy.ts:135 | `if (privTradeId !== null)` (no side) | recording a deliberate buy returns a row id or throws, never null (deliberateRecord.ts:117-157) | approved |
| 329 | releaseDeliberateHold, execution/deliberateConfirm.ts:147 | `if (!verdict)` (yes side) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 330 | confirmDeliberateBuy, execution/deliberateConfirm.ts:197 | `verdict ? null : deliberateHeldReason(ctx, instruction.token)` (part 2) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 331 | confirmDeliberateBuy, execution/deliberateConfirm.ts:198 | `if (held)` (yes side) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 332 | confirmDeliberateBuy, execution/deliberateConfirm.ts:200 | `verdict ?? (held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.de...` (part 2) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 333 | confirmDeliberateBuy, execution/deliberateConfirm.ts:201 | `held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail } : { p...` (part 1) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 334 | confirmDeliberateBuy, execution/deliberateConfirm.ts:201 | `held ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail } : { p...` (part 2) | the only caller always passes its verdict (deliberateConfirm.ts:327-329, 391) |  |
| 335 | confirmDeliberateBuy, execution/deliberateConfirm.ts:212 | `v.heldDetail ?? 'the chain still holds this token'` (part 2) | a 'held' refusal always carries its detail (deliberateConfirm.ts:128) |  |
| 336 | confirmDeliberateBuy, execution/deliberateConfirm.ts:219 | `DELIBERATE_GUARD_TEXT[guard] ?? guard` (part 2) | every guard name has a text in the same file (deliberateConfirm.ts:153, src/risk/riskManager.ts:467) |  |
| 337 | confirmDeliberateBuy, execution/deliberateConfirm.ts:241 | `DELIBERATE_GUARD_TEXT[guard] ?? guard [2]` (part 2) | every guard name has a text in the same file (deliberateConfirm.ts:153, src/risk/riskManager.ts:467) |  |
| 338 | runDeliberateBuy, execution/deliberateConfirm.ts:319 | `if (!dex)` (yes side) | every chain template has V2 DEXes (src/chain/templates.ts:17-212) |  |
| 339 | runDeliberateBuy, execution/deliberateConfirm.ts:337 | `` ctx.chain.explorerUrl ? `${ctx.chain.explorerUrl}/tx/${txHash}` : txHash `` (part 2) | every chain template has an explorer address (src/chain/templates.ts:40-229) |  |
| 340 | recordDeliberateBuy, execution/deliberateRecord.ts:39 | `mayBeMissing(txHash) ?? 'mev_bundle'` (part 2) | every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) | approved |
| 341 | recordLandedIntent, execution/intentArm.ts:170 | `landed.balance?.toString() ?? null` (part 2) | a held-without-receipt buy is always reported with its balance (src/execution/intents.ts:76) |  |
| 342 | recordLandedIntent, execution/intentArm.ts:180 | `landed.balance?.toString() ?? 'some'` (part 2) | a held-without-receipt buy is always reported with its balance (src/execution/intents.ts:76) |  |
| 343 | onIntentPositionClosed, execution/intentArm.ts:393 | `if (!row \|\| !armed)` (yes side) | the arming record is stored before the close hook is registered (intentArm.ts:262-265) |  |
| 344 | recoveredTradeRow, execution/intentCommon.ts:116 | `row.pool_type ?? 'v2'` (part 2) | every intent insert stores the pool type (submitBuy.ts:164, deliberateBuy.steps.ts:175) |  |
| 345 | receiptDecision, execution/intents.steps.ts:65 | `t.takeover?.by ?? null` (part 2) | every takeover hash is stored with who took it (src/submission/txSettle.steps.replace.ts:311) | approved |
| 346 | decideIntent, execution/intents.ts:62 | `if (intentNonce === null)` (yes side) | a signed intent always has a nonce (src/infra/db/buyIntents.ts:151) | approved |
| 347 | recordAndArmSnipeV2, execution/snipeV2.steps.ts:259 | `mayBeMissing(realHash) ?? 'mev_bundle'` (part 2) | every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) | approved |
| 348 | recordAndArmSnipeV3, execution/snipeV3.steps.ts:323 | `mayBeMissing(realHash) ?? 'mev_bundle'` (part 2) | every send returns a real hash or throws (type Promise<string>, src/submission/txManager.ts:87) | approved |
| 349 | attemptTargets, exit/attemptRecord.steps.ts:19 | `row.tier_target ? JSON.parse(row.tier_target) : []` (part 2) | a partial attempt always stores its targets as a JSON list (src/exit/partialSell.steps.sell.ts:183) |  |
| 350 | attemptTargets, exit/attemptRecord.steps.ts:20 | `Array.isArray(v) ? v.map((x) => String(x)) : []` (part 2) | a partial attempt always stores its targets as a JSON list (src/exit/partialSell.steps.sell.ts:183) |  |
| 351 | closeRecordedSale, exit/attemptRecord.steps.ts:56 | `(await ctx.httpProvider.getTransaction(hash))?.nonce ?? row.nonce ?? 0` (part 3) | an exit attempt that landed always has a nonce (src/exit/attemptRecorder.ts:204-220) |  |
| 352 | onFinality, exit/attemptRecord.steps.ts:86 | `` removable ? `The sell can no longer land: ${removedRowText(removable)}` : '' `` (part 2) | the row is the sell row this same recovery just wrote (src/exit/attemptRecord.ts), so it can be removed |  |
| 353 | decideExitAttempt, exit/attempts.ts:60 | `t.takeover?.by ?? null` (part 2) | every takeover hash is stored with who took it | approved |
| 354 | decideExitAttempt, exit/attempts.ts:74 | `if (row.nonce === null)` (yes side) | an exit attempt row always has a nonce | approved |
| 355 | attachTicket, exit/exitBudget.ts:93 | `if (ticket === null)` (no side) | each budget belongs to one sell, which attaches its ticket once (src/api/emergencyJob.ts:215, fullSell.ts:94) |  |
| 356 | guardOrFallback, exit/fullSell.steps.fallback.ts:60 | `guard ?? { recon: null, held: await readContract(ctx, { address: tokenAddress, abi: ERC20_ABI, fn: 'balance...` (part 2) | the no-double-sell guard answer is set for every private sell that did not land | approved |
| 357 | guardOrFallback, exit/fullSell.steps.fallback.ts:90 | `recon.hash ?? priv.lastSignedHash ?? null` (part 2) | an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) | approved |
| 358 | guardOrFallback, exit/fullSell.steps.fallback.ts:90 | `recon.hash ?? priv.lastSignedHash ?? null` (part 3) | an 'included' answer always carries its hash (src/submission/mev/inclusion.ts:193) | approved |
| 359 | finishClose, exit/fullSell.steps.ts:147 | `if (ref.kind === 'trade')` (no side) | only a trade position sets closePending; an intent position closes at once (fullSell.steps.record.ts:159) | approved |
| 360 | executeFullSell, exit/fullSell.ts:136 | `if (report)` (yes side) | only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |  |
| 361 | executeFullSell, exit/fullSell.ts:136 | `done ? null : 'the in-flight exit it upgraded left the position held'` (part 1) | only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |  |
| 362 | executeFullSell, exit/fullSell.ts:136 | `done ? null : 'the in-flight exit it upgraded left the position held'` (part 2) | only the dashboard's sells pass a report, never an anti-rug exit (exitTrigger.ts:263) |  |
| 363 | executeFullSell, exit/fullSell.ts:159 | `if (report) [3]` (yes side) | the exit worker passes a monitor and no report, the dashboard a report and no monitor (worker.ts:130, controls.steps.ts:123, emergencyJob.ts:220) |  |
| 364 | executeFullSell, exit/fullSell.ts:173 | `if (report) [4]` (yes side) | only dashboard sells pass a report, and they skip the routine pause (fullSell.ts:171) |  |
| 365 | fullSellLocked, exit/fullSell.ts:332 | `asUnknown(dex.dexType) === 'v3' ? ', no fee tier' : ''` (part 2) | a DEX is V2 or V3 (type DexConfig); the V3 without a fee tier is covered | approved |
| 366 | recordPartial, exit/partialSell.steps.record.ts:37 | `if (txHash)` (no side) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 367 | recordPartial, exit/partialSell.steps.record.ts:46 | `txHash \|\| null` (part 2) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 368 | recordPartial, exit/partialSell.steps.record.ts:68 | `if (txHash) [2]` (no side) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 369 | recordPartial, exit/partialSell.steps.record.ts:91 | `txHash ? recordLandedExitSell(pRec.id, partialRow, () => { if (!monitorClosed(state)) persistMonitorState({...` (part 2) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 370 | recordPartial, exit/partialSell.steps.record.ts:98 | `if (!txHash)` (yes side) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 371 | closeAfterPartial, exit/partialSell.steps.record.ts:154 | `if (txHash)` (no side) | a private send returns a hash or throws, so a partial sell always has one here | approved |
| 372 | closeAfterPartial, exit/partialSell.steps.record.ts:159 | `tier ? sum + tier.percent : sum` (part 2) | completed tier numbers always name configured tiers | approved |
| 373 | formatExitReason, exit/pollStrategy.steps.ts:124 | `switch (reason)` (part 4) | the three callers pass only the three reasons above it (pollStrategy.steps.ts:29, 66, 90) |  |
| 374 | rebaselineLegacyState, exit/pollStrategy.ts:58 | `if (ref.kind === 'trade')` (no side) | old states come only from the database, which holds trade positions only (monitor.ts:219-223) |  |
| 375 | pollExitStrategy, exit/pollStrategy.ts:212 | `if (decimals !== null)` (no side) | a price exists only when the decimals are known | approved |
| 376 | rebindExitPosition, exit/positionMemory.ts:330 | `if (from.kind === 'intent')` (no side) | the only caller moves an intent position (intentArm.ts:290) |  |
| 377 | probePricePerToken, exit/pricing.ts:97 | `if (probeAmountRaw <= 0n)` (yes side) | every caller passes a probe of at least 1 (probeAmountFor, pricing.ts:77) |  |
| 378 | floorFor, exit/publicFallbackV2.steps.ts:65 | `if (e instanceof FloorRefused)` (no side) | the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) | approved |
| 379 | swapFallbackV2, exit/publicFallbackV2.steps.ts:262 | `if (!ctx.wallet.provider)` (yes side) | every chain's wallet is built with its provider (src/chain/context.ts) | approved |
| 380 | executePublicFallbackSell, exit/publicFallbackV2.ts:39 | `onSent: () => void = () => undefined` (part 1) | the only caller always passes this function (fullSell.steps.fallback.ts) | approved |
| 381 | floorFor, exit/publicFallbackV3.steps.ts:64 | `if (e instanceof FloorRefused)` (no side) | the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) | approved |
| 382 | swapFallbackV3, exit/publicFallbackV3.steps.ts:222 | `if (!ctx.wallet.provider)` (yes side) | every chain's wallet is built with its provider (src/chain/context.ts) | approved |
| 383 | sellRowForRemoval, exit/reorg.ts:64 | `if (row.action !== 'sell' && row.action !== 'partial_sell')` (yes side) | the callers pass the id of the sell row their own exit wrote |  |
| 384 | sellRowForRemoval, exit/reorg.ts:65 | `if (getExitState.get(rowId) \|\| getLpBaseline.get(rowId))` (yes side) | exit_state and lp_baseline are keyed by buy rows, and the callers pass a sell row |  |
| 385 | routineSellFloor, exit/sellFloor.ts:124 | `if (e instanceof FloorRefused)` (no side) | the floor helpers throw only FloorRefused (src/submission/minOut.ts:31-64) |  |
| 386 | sendAsTakeover, exit/sellTx.ts:140 | `if (t === null)` (yes side) | both callers ask only when a lent nonce exists (publicFallbackV2.steps.ts:125, publicFallbackV3.steps.ts:119) |  |
| 387 | reasonRank, exit/worker.ts:89 | `switch (reason)` (part 5) | every exit reason has its own case (type ExitReason) |  |
| 388 | withNonceLock, infra/concurrency/nonceAuthority.ts:450 | `opts.op ?? 'unnamed'` (part 2) | every caller names its op (src/exit/sellPolicy.ts:58-68) |  |
| 389 | lockKey, infra/concurrency/nonceLockQueue.ts:68 | `if (typeof chain !== 'string' \|\| !/^[A-Za-z0-9_-]+$/.test(chain))` (yes side) | the callers pass the configured chain name and the wallet's own address (types, src/chain/context.ts) |  |
| 390 | lockKey, infra/concurrency/nonceLockQueue.ts:70 | `if (typeof walletAddress !== 'string' \|\| walletAddress === '')` (yes side) | the callers pass the configured chain name and the wallet's own address (types, src/chain/context.ts) |  |
| 391 | abortReason, infra/concurrency/nonceLockQueue.ts:94 | `if (r instanceof Error)` (no side) | every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |  |
| 392 | abortReason, infra/concurrency/nonceLockQueue.ts:95 | `r === undefined ? 'aborted' : reasonText(r)` (part 1) | every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |  |
| 393 | abortReason, infra/concurrency/nonceLockQueue.ts:95 | `r === undefined ? 'aborted' : reasonText(r)` (part 2) | every abort in the bot gives an Error as its reason (src/app/exitWatchdog.ts:76, src/infra/withTimeout.ts:51) |  |
| 394 | NonceLockError.constructor, infra/concurrency/nonceLockTypes.ts:59 | `fields.chain ?? null` (part 2) | every caller passes the chain (idsOf) |  |
| 395 | attemptBid, submission/mev/bids.ts:203 | `a.tipCapWei ?? ('maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n)` (part 2) | every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |  |
| 396 | attemptBid, submission/mev/bids.ts:203 | `'maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n` (part 1) | every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |  |
| 397 | attemptBid, submission/mev/bids.ts:203 | `'maxPriorityFeePerGas' in market ? market.maxPriorityFeePerGas : 0n` (part 2) | every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |  |
| 398 | attemptBid, submission/mev/bids.ts:206 | `a.tipCapKnob ?? 'the tip ceiling'` (part 2) | every attempt carries its tip cap and the name of its setting (reconciliation.steps.attempt.ts:80-83) |  |
| 399 | cancelOutcome, submission/mev/bloxroute.steps.ts:397 | `switch (settled.kind)` (part 6) | this settle passes no upgrade signal | approved |
| 400 | cancelOnSigned, submission/mev/bloxrouteCancel.ts:40 | `broadcast.leg ?? 'buy'` (part 2) | every send names its leg (src/execution/submitBuy.ts:126, src/submission/txManager.ts:240, 394) |  |
| 401 | decideAttemptBundle, submission/mev/flashbots.steps.ts:484 | `decided?.receipt?.blockNumber ?? targetBlock` (part 2) | an 'included' or 'reverted' answer always carries its receipt | approved |
| 402 | raceTakeoverBundle, submission/mev/flashbots.steps.ts:559 | `result.waitUntilCannotLand ? result.waitUntilCannotLand().then(() => { ended = true; }) : Promise.resolve()` (part 2) | every Flashbots attempt result carries this wait | approved |
| 403 | signAndBroadcast, submission/mev/passthrough.steps.ts:140 | `if (!sendProvider)` (yes side) | every chain's wallet is built with its provider (src/chain/context.ts) | approved |
| 404 | settledResult, submission/mev/passthrough.steps.ts:252 | `if (settled.kind === 'antirug-takeover-due')` (yes side) | the passthrough settle passes no upgrade signal | approved |
| 405 | specDefault, submission/mev/reconcileConfig.ts:17 | `if (typeof d !== 'number')` (yes side) | the three settings read here have number defaults in the same table |  |
| 406 | buildReconcileConfig, submission/mev/reconcileConfig.ts:147 | `reconcileChain?.name ?? '(none)'` (part 2) | every caller passes its chain, which has a name |  |
| 407 | belowBumpError, submission/mev/reconciliation.steps.attempt.ts:112 | `broadcast?.finality?.alert ?? alert` (part 2) | every send that gets here has a finality alert | approved |
| 408 | submitWithReconciliation, submission/mev/reconciliation.ts:135 | `alert: (msg: string) => Promise<void> = async () => {}` (part 1) | all three strategies pass their own alert | approved |
| 409 | approvePrivatelyLocked, submission/privateApproval.ts:135 | `opts.caller ?? 'unnamed caller'` (part 2) | every caller gives its name (armPosition.ts:121, sellTx.ts:381) |  |
| 410 | approvePrivatelyLocked, submission/privateApproval.ts:170 | `opts.currentAllowance === undefined ? 'unknown' : opts.currentAllowance.toString()` (part 1) | a lent nonce reaches only exit approvals, which pass the allowance they read (sellTx.ts:381-385) |  |
| 411 | createMevStrategy, submission/txManager.ts:35 | `switch (chain.mevStrategy)` (part 4) | every MEV strategy has its own case (type mevStrategy) |  |
| 412 | sendTxWithRetry, submission/txManager.ts:90 | `if (asUnknown(providerOrCtx) === null \|\| typeof providerOrCtx !== 'object' \|\| !('chain' in providerOrCtx) \|...` (yes side) | every caller passes its chain context (type ChainContext) |  |
| 413 | escalatePrivateBuy, submission/txManager.ts:383 | `isRefusal: (e: unknown) => boolean = () => false` (part 1) | the only caller passes this check (deliberateBuy.steps.ts:188) |  |
| 414 | nodeErrorText, submission/txSettle.steps.replace.ts:45 | `typeof text === 'string' && text !== '' ? text : String(err)` (part 2) | every Error carries a message |  |
| 415 | sameAddr, submission/txSettle.steps.ts:20 | `b ?? ''` (part 2) | the bot's own transactions always have a recipient |  |
| 416 | settleAlert, submission/txSettle.steps.ts:109 | `if (ctx.chain.displayName)` (no side) | every chain has a display name | approved |
| 417 | settleUnderLock, submission/txSettle.ts:81 | `ctx.log ?? log` (part 2) | every caller passes its log | approved |
| 418 | settleUnderLock, submission/txSettle.ts:168 | `t.r.field === 'maxPriorityFeePerGas' ? 'MEV_SELL_MAX_PRIORITY_FEE_GWEI' : t.knob` (part 1) | the takeover's tip can always reach the needed value (fee math) | approved |

## 3. What the answer changes

Each area must reach 90% on its own. "Tests still to write" are the code paths a test can reach; 28-52 covers buy and exit, 28-53 the other three.

| Area | Now | If all of list 2 is approved | Tests still to write (paths) | Paths needed for 90% if approved | Paths needed for 90% if not |
|---|---:|---:|---:|---:|---:|
| buy | 80.89% | 87.12% | 107 | 24 | 82 |
| exit | 88.80% | 94.69% | 72 | 0 | 18 |
| anti-rug | 75.26% | 87.09% | 106 | 24 | 140 |
| nonce | 81.99% | 94.62% | 15 | 0 | 26 |
| submission | 89.39% | 95.84% | 53 | 0 | 9 |

Without any approval, anti-rug and nonce cannot reach 90%: their tests can reach 106 and 15 more paths, and they need 140 and 26. The full record, one row per path, is `28-COVERAGE.md`.

## Operator's answer

Asked by the orchestrator on 2026-12-22, after the operator was shown the numbers of 28-50. The questions are shortened; the answers are verbatim. Recorded as D-25 in `28-CONTEXT.md`.

1. **List 1:** close these 28 old test items with no further work (AUD-TESTQ-005 to -029, and the 3 unused honeypot sample files, which stay as they are)? Answer: "Close all 28 (Recommended)" (option text: "The 25 notes are closed as won't-fix with your answer as the record. The 3 sample files stay in the repo, unused.")
2. **List 2:** 418 code branches are proposed as impossible for the running bot to reach. Which do you approve? Answer: "Approve 396, test 22 (Recommended)" (option text: "The 22 are 12 branches for a failed rug-watcher block listener and 10 wallet-lock guards. They can be tested, so plan 28-53 writes tests for them instead of leaving them out.")
3. **IN-95:** rename one of the two test registries, or keep both names? Answer: "Keep the names (Recommended)"
4. **Four older open findings no plan closes** (AUD-ROOT-002, AUD-REAUDIT-003, AUD-REAUDIT-004, AUD-SECRET-002). Answer: "Fix 3, close 1 (Recommended)" (option text: "Plan 28-54 makes the three small fixes, and AUD-SECRET-002 is closed as won't-fix. All four are about tests and coverage, which is this phase's subject.")

**The 22 rows of list 2 that are not approved.** Plan 28-53 tests them; their scenarios are in `28-COVERAGE.md`.

- Rug-watcher block listener (12): 120, 130, 131, 132, 134, 135, 136, 137, 140, 141, 142, 143. Row 136 was approved in Phase 27; this answer replaces that approval.
- Wallet-lock guards (10): 253, 254, 256, 257, 258, 259, 260, 261, 389, 390.

**Coverage with the 396 left out:** buy 87.12%, exit 94.69%, anti-rug 85.83%, nonce 91.35%, submission 95.84%. Buy needs 24 more paths for 90% and anti-rug 35.

**The three findings plan 28-54 (Task 2) fixes and closes.** They stay open until then.

- AUD-ROOT-002: fix the coverage exclude in `vitest.config.ts`, which names `src/dashboard/**`, a folder that does not exist. The rest of its recommendation is the coverage floors in CI, 28-54 Task 1.
- AUD-REAUDIT-003: add `process.getBuiltinModule` to the banned forms in the spawn-site gate (`test/unit/rails/spawnSites.test.ts`).
- AUD-REAUDIT-004: extend the same gate so `railsEntry: setup-fork` is accepted only in the rail proof test files.
