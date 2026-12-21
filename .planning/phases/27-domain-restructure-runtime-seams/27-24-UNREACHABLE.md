> **Record of D-40 (27-CONTEXT.md; operator, 2026-12-17).** This is the batch of not-reachable candidates put to the operator after 27-24's six slices, kept verbatim below. Operator's answer, verbatim: "Accept all (Recommended)" (the question wording and the "(Recommended)" label were the orchestrator's). Applied: the PROPOSED pin was taken (`submitWithReconciliation` 137:8 and 145:8 pinned by `test/realpath/characterization/bloxrouteStrategy.test.ts`, commit `b3c899ce`), the other 91 ids (87 distinct) were added to their functions' `unreachable=` lists in 27-MONEY-PATH.md, and the direct-call/stand-in arms are accepted as pins. The text below says the approved list "was not edited"; that was true when the batch was written, before D-40. Line:column ids refer to the source as of the 27-24 slices (code unchanged since commit `2404abd2` for these files).

# 27-24: the not-reachable candidates, one batch (slices 1-6)

Plan 27-24 pinned all 23 money-path functions (the 23 AC16 lines) with real-path tests, in 6 slices. After that, each function's coverage check still lists some uncovered branch points that are NOT on the list you approved in 27-23 (the "outside-approved-list" ids). Every one of them was looked at and none could be reached by a test. This file lists each with a one-line reason, grouped by why it cannot happen. The approved list itself was not edited (the AC-16 check refuses any change to it); if you accept these, the continuation records your ruling next to the AC-16 results.

Ids are `<line>:<column>` in the named source file. "Same as" points to an earlier line with the same cause.

## The one question

Accept all listed candidates as not reachable (recommended), or name the ids you reject. Each rejected id becomes a test the continuation must write.

## Totals

- 93 candidate ids across 21 functions (89 distinct source points: signAndSubmit repeats 3 of FlashbotsMevStrategy.sendTransaction's ids and signAndSettle repeats 1 of PassthroughMevStrategy.sendTransaction's, because each is nested in the other).
- If you accept the proposal below (pin 2 ids instead of asking), 91 remain (87 distinct).
- dispatchAntiRugExit and recordAttemptFromChain have none.

Per function (ids on its AC16 line):

| Function | Candidates |
|---|---:|
| fullSellLocked | 10 |
| settleUnderLock | 8 |
| submitWithReconciliation | 7 |
| FlashbotsMevStrategy.sendTransaction | 4 |
| signAndSubmit | 3 |
| PassthroughMevStrategy.sendTransaction | 1 |
| signAndSettle | 1 |
| BloxrouteMevStrategy.sendTransaction | 2 |
| BloxrouteMevStrategy.settleOpenNonce | 2 |
| executePartialSell | 22 |
| executePublicFallbackSell | 3 |
| executePublicFallbackSellV3 | 1 |
| pollExitStrategy | 4 |
| decideExitAttempt | 2 |
| deliberateBuyBody | 12 |
| snipeNewV3Pool | 1 |
| snipeNewPair | 1 |
| decideIntent | 4 |
| controlRoutes | 1 |
| scheduleConfirmBlocksGate | 2 |
| delegatesOnlyToImplementationSlot | 2 |
| dispatchAntiRugExit | 0 |
| recordAttemptFromChain | 0 |
| **Total** | **93** |

Per kind (ids on the AC16 lines; distinct source points in brackets):

| Kind | Ids | What it means |
|---|---:|---|
| A value the code itself always sets | 44 (43) | types, always-filled fields, or a helper of the bot that always returns or sets the value |
| An order of events the code's own sequencing rules out | 23 (23) | a lock, a flag or an earlier step always comes first, so the branch would need events in an order that cannot happen |
| A caller that always passes something (or never passes it) | 11 (10) | the bot's own callers always hand over the value (a default never used), or never hand over the thing that would lead here |
| A library or the chain that always answers the same way | 11 (9) | ethers, better-sqlite3, the Flashbots library or the EVM always behave in a way that rules the branch out |
| A state only something outside the bot could cause | 4 (4) | a row deleted by hand, an RPC endpoint whose block number goes backwards |

## Proposal: pin 2 ids instead of asking (submitWithReconciliation)

Slice 3's strategy test files make direct strategy calls with no broadcast handle, and that reaches two of slice 2's submitWithReconciliation candidates: 137:8 (no handle when an escalation misses) and 145:8 (no finality on the handle). Measured once in slice 6: `test/realpath/characterization/bloxrouteStrategy.test.ts` alone covers both. Proposed: add that file to submitWithReconciliation's `pins=` (its AC16 line, `pins` token only). Then those two are pinned and leave this list. They are listed below anyway, marked PROPOSED.

## Candidates by function

### fullSellLocked (`src/exit/fullSell.ts`): 10

*A value the code itself always sets*

- `539:143`: a DEX is always V2 or V3 (the type allows nothing else)
- `794:72`: the last target block and its planned time are always set together
- `867:81`: the no-double-sell guard result is always set for every not-landed private sell
- `887:43`: an 'included' inclusion answer always carries its hash
- `887:66`: an 'included' inclusion answer always carries its hash (third operand)

*An order of events the code's own sequencing rules out*

- `412:8`: finishClose only runs inside the trade-position branch, so the position is always a trade there
- `457:47`: the sell deadline is always set before the finality handler can run

*A library or the chain that always answers the same way*

- `1111:20`: better-sqlite3 always returns lastInsertRowid for an insert
- `1129:50`: better-sqlite3 always returns lastInsertRowid for an insert

*A state only something outside the bot could cause*

- `496:8`: the sell row is gone only if someone deletes it by hand; nothing in the bot removes a full sell's row there

### settleUnderLock (`src/submission/txSettle.ts`): 8

*A value the code itself always sets*

- `165:17`: every chain has a display name
- `392:8`: every replacement raises a fee by at least 12.5 percent, so its hash is always new
- `396:246`: the onSigned hooks only throw Error objects (same class as the approved "non-Error thrown" ids)
- `477:8`: the anti-rug gas ceilings always exist (checked at boot; only editing the environment mid-run could remove them)
- `770:89`: the takeover's tip can always reach the needed value (fee math)

*An order of events the code's own sequencing rules out*

- `370:8`: a replacement is only sent while the settle still holds the wallet lock
- `785:24`: the upgrade wait is only replaced by its own handler, so it is still current when it resolves
- `793:24`: a yield wait is either current when it resolves or never resolves (a lend drops it)

### submitWithReconciliation (`src/submission/mev/reconciliation.ts`): 7

*An order of events the code's own sequencing rules out*

- `271:12`: the hash compared here was written to the handle a moment before, nothing changes it in between
- `627:12`: after the first lost race every strategy drops its takeover, so a second lost race cannot happen

*A caller that always passes something (or never passes it)*

- `123:44`: all three strategies always pass their own alert function (the default is never used)
- `123:56`: the default alert function itself (never used, same reason)
- `137:8`: sendTxWithRetry always passes a broadcast handle (PROPOSED: pinned instead, see below)
- `145:8`: sendTxWithRetry always sets the handle's finality (PROPOSED: pinned instead, see below)
- `492:60`: sendTxWithRetry always sets the finality alert, so the fallback alert is never used

### FlashbotsMevStrategy.sendTransaction (`src/submission/mev/flashbots.ts`): 4

*A value the code itself always sets*

- `195:18`: every Flashbots attempt result carries waitUntilCannotLand
- `547:64`: an 'included' or 'reverted' inclusion answer always carries its receipt

*A library or the chain that always answers the same way*

- `450:12`: the Flashbots library computes each bundle transaction hash itself from the signed bytes
- `453:73`: the Flashbots library always reads the nonce from the signed transaction

### signAndSubmit (`src/submission/mev/flashbots.ts`): 3

*A value the code itself always sets*

- `547:64`: same as FlashbotsMevStrategy.sendTransaction 547:64

*A library or the chain that always answers the same way*

- `450:12`: same as FlashbotsMevStrategy.sendTransaction 450:12 (nested function, same source line)
- `453:73`: same as FlashbotsMevStrategy.sendTransaction 453:73

### PassthroughMevStrategy.sendTransaction (`src/submission/mev/passthrough.ts`): 1

*A caller that always passes something (or never passes it)*

- `345:12`: the passthrough settle never passes an anti-rug upgrade signal, so the settle can never answer 'antirug-takeover-due'

### signAndSettle (`src/submission/mev/passthrough.ts`): 1

*A caller that always passes something (or never passes it)*

- `345:12`: same as PassthroughMevStrategy.sendTransaction 345:12 (nested function, same source line)

### BloxrouteMevStrategy.sendTransaction (`src/submission/mev/bloxroute.ts`): 2

*An order of events the code's own sequencing rules out*

- `174:12`: a lender only lends after the same fee check passed, so the taker's identical check cannot fail
- `368:20`: this attempt's hash is always the last relayed one when its error is thrown

### BloxrouteMevStrategy.settleOpenNonce (`src/submission/mev/bloxroute.ts`): 2

*A caller that always passes something (or never passes it)*

- `562:12`: this settle never passes an anti-rug upgrade signal, so 'antirug-takeover-due' cannot be answered

*A library or the chain that always answers the same way*

- `528:16`: a zero-value transfer from the wallet to itself runs no code and cannot revert

### executePartialSell (`src/exit/partialSell.ts`): 22

*A value the code itself always sets*

- `194:8`: the attempt row is always written (fail-closed) before the first send, so its id is set
- `319:15`: a DEX is always V2 or V3 (checked earlier at line 248)
- `404:8`: sendTxWithRetry always returns a hash or throws (a yield returns earlier)
- `413:30`: same as 404:8
- `436:21`: same as 404:8
- `438:20`: same as 404:8 (both arms start at this id)
- `462:18`: same as 404:8
- `465:12`: same as 404:8
- `511:8`: same as 404:8
- `516:51`: completed tier numbers always name configured tiers

*An order of events the code's own sequencing rules out*

- `159:50`: the partial deadline is always set before a reorg repair can reach this line
- `217:8`: the poll checks for a closed monitor just before, with no wait in between
- `379:16`: the partial only holds a lent grant once promoted, and a promoted partial returns before this line
- `383:45`: same as 379:16
- `384:44`: same as 379:16
- `460:22`: nothing can close the monitor while the partial holds the sell lock and its sale has landed
- `536:12`: the anti-rug preemption error is only thrown by approvals, which finish before this point
- `536:39`: same as 536:12
- `536:77`: same as 536:12

*A library or the chain that always answers the same way*

- `177:12`: ethers' 250 ms request cache returns the same receipt that was just read
- `184:45`: ethers' 250 ms request cache returns the same receipt, so its block number is there

*A state only something outside the bot could cause*

- `192:8`: the partial's row is gone only if someone deletes it by hand

### executePublicFallbackSell (`src/exit/publicFallbackV2.ts`): 3

*A value the code itself always sets*

- `66:12`: the floor helpers only ever throw FloorRefused

*A caller that always passes something (or never passes it)*

- `44:4`: its only caller (fullSellLocked) always passes onSent (the default is never used)
- `44:31`: the default onSent function itself (never used, same reason)

### executePublicFallbackSellV3 (`src/exit/publicFallbackV3.ts`): 1

*A value the code itself always sets*

- `59:12`: same as the V2 fallback 66:12: the floor helpers only throw FloorRefused

### pollExitStrategy (`src/exit/pollStrategy.ts`): 4

*A value the code itself always sets*

- `204:4`: every monitor gets a probe amount before its first poll (new ones at start, restored ones at resume)
- `206:42`: same as 204:4
- `242:4`: a price is only produced when the token decimals are known

*An order of events the code's own sequencing rules out*

- `202:4`: every close stops the poll in the same step, so a poll tick never starts on a closed monitor

### decideExitAttempt (`src/exit/attempts.ts`): 2

*A value the code itself always sets*

- `136:99`: every takeover-tagged hash is written with who took it over
- `150:8`: the bot always writes a nonce on an exit attempt row

### deliberateBuyBody (`src/execution/deliberateBuy.ts`): 12

*A value the code itself always sets*

- `239:13`: recordAndArmDeliberateBuy always returns a row id (a number) or throws
- `259:45`: an 'included' inclusion answer always carries its hash
- `272:12`: same as 239:13
- `277:46`: an 'included' inclusion answer always carries its receipt
- `388:52`: the affordability check always names a reason when it refuses
- `430:62`: the floor helpers only ever throw FloorRefused
- `641:4`: same as 239:13
- `646:38`: a mined or lost-race settle answer always carries its receipt

*An order of events the code's own sequencing rules out*

- `114:8`: the intent id is set inside the private leg before this hook can run
- `460:84`: the public leg runs only after the private leg set the intent id

*A caller that always passes something (or never passes it)*

- `611:15`: the deliberate public leg never passes an upgrade signal, so the settle never answers 'upgraded'

*A state only something outside the bot could cause*

- `461:79`: the intent row is gone only if someone deletes it by hand

### snipeNewV3Pool (`src/execution/snipeV3.ts`): 1

*A value the code itself always sets*

- `440:32`: every strategy returns a real hash or throws, so the "mev_bundle" fallback text is never used

### snipeNewPair (`src/execution/snipeV2.ts`): 1

*A value the code itself always sets*

- `386:32`: same as snipeNewV3Pool 440:32

### decideIntent (`src/execution/intents.ts`): 4

*A value the code itself always sets*

- `115:47`: every takeover-tagged intent hash is written with who took it over
- `137:8`: a 'signed' intent always has a nonce (the only writer of that state sets it)

*An order of events the code's own sequencing rules out*

- `143:82`: the buy's own hash is always appended before any takeover or cancel hash
- `144:78`: same as 143:82

### controlRoutes (`src/api/routes/controls.ts`): 1

*A value the code itself always sets*

- `157:45`: executeFullSell always names a reason when it returns false

### scheduleConfirmBlocksGate (`src/anti-rug/signals/confirmGate.ts`): 2

*A library or the chain that always answers the same way*

- `172:8`: ethers' block-listener install never fails, let alone after the listener already ran

*A state only something outside the bot could cause*

- `82:8`: the same block number arrives twice only if the RPC endpoint's block number goes backwards; the harness cannot move it back

### delegatesOnlyToImplementationSlot (`src/safety/honeypot/proxyProof.ts`): 2

*A value the code itself always sets*

- `276:20`: the fold helper handles every opcode the proof sends it, so it never answers "none"

*A library or the chain that always answers the same way*

- `185:12`: ethers' getCode always returns valid hex (or the read fails first), so no byte is ever not-a-number

## Arms reached only by a direct call or a stand-in (separate question, recommended: accept)

These ARE pinned, so they are not in the lists above. But the test reaches them by calling the exported function itself with arguments the bot's own callers never send in that form, or through a stand-in for a library answer the harness cannot produce. They still run today's real code, so a break-up that changes them is still caught. Recommended: accept these pins as they are. If you would rather not count a direct-call pin, say which and the continuation records it as not reachable instead.

- fullSellLocked 535:8 (slice 1): a V3 position with no fee tier, sold through a direct executeFullSell call.
- decideExitAttempt 113:8, its else (slice 4): the same attempt decided twice at once; the bot decides one attempt at a time.
- executePartialSell 248:8 (slice 4): a V3 position with no fee tier, called directly.
- snipeNewPair 66:8 and snipeNewV3Pool 91:8 (slice 5): a pair or pool with no wrapped-native side (the listener forwards such events, so this one is close to real).
- snipeNewPair 70:4 and snipeNewV3Pool 96:4 (slice 5): the launch event delivered again after the buy (as a reconnect's rescan would).
- snipeNewV3Pool 117 (slice 5): liquidity "present" (the Telegram alpha path's argument).
- snipeNewV3Pool 118:4 (slice 5): a V3 pool whose block holds no Mint.
- decideIntent (slice 5): three "open" cases called directly with the boot pass's own arguments, only to read the reason it returns.
- dispatchAntiRugExit 237:72, 262:72, 383:68 (slice 6): an evaluation with no signals; the bot only dispatches unsafe verdicts, which have signals.
- dispatchAntiRugExit 218:128, 273:31, 274:38, 275:43 (slice 6): a dispatch with no options; the bot's escape always passes all four.
- scheduleConfirmBlocksGate 154:88 (slice 6): an evaluation with no signals (same reason).
- scheduleConfirmBlocksGate 177:8, true arm (slice 6): a failed block-listener install for a real rug event, through a wrapper around the provider (ethers never fails this install; the existing AUD-ANTIRUG-037 test uses the same method).
- scheduleConfirmBlocksGate 51:4 (slice 6, cited test AUD-ANTIRUG-003): confirm blocks set to 0 on the loaded config; the settings parser refuses 0 at boot.
- delegatesOnlyToImplementationSlot (slice 6): the 38 crafted bytecodes go through the safety bank's own scan call (isMutableTokenForChain with its own two arguments) rather than 38 launches; one case goes through a real launch.

## Kinds, in plain words

- **A value the code itself always sets**: types, always-filled fields, or a helper of the bot that always returns or sets the value.
- **An order of events the code's own sequencing rules out**: a lock, a flag or an earlier step always comes first, so the branch would need events in an order that cannot happen.
- **A caller that always passes something (or never passes it)**: the bot's own callers always hand over the value (a default never used), or never hand over the thing that would lead here.
- **A library or the chain that always answers the same way**: ethers, better-sqlite3, the Flashbots library or the EVM always behave in a way that rules the branch out.
- **A state only something outside the bot could cause**: a row deleted by hand, an RPC endpoint whose block number goes backwards.

## Also for you (not part of the question; no answer needed now)

Untested possibilities each slice noted while working. None was tested, so none stopped the work; each is described in full in the slice notes:

- Slice 6 (capital, untested): an EIP-1967 proxy token whose OWN code can rewrite its implementation slot (through an upgrade function with a name not on the bot's selector lists) passes the proxy gate today, so such a token could be bought and later switched to one that blocks selling. It may be the same known limit as a plain token with an unlisted setter name.
- Slice 5 (capital, untested): with non-default settings (more MEV_BUY_TARGET_BLOCKS, or a shorter MEV_CONFIRM_WINDOW_MS), a buy can keep the wallet while an anti-rug sell waits behind it.
- Slice 4 (capital, untested): on a chain with sub-second blocks, the public fallback sell could sign with a stale nonce right after a fast approval and fail once.
- Slice 2 (untested): a settle step-aside decided from cached reads if two blocks arrive within 250 ms.
- Findings with a knownBug test (not capital): F27-TX-001 (slice 2), F27-BUY-001 (slice 5), F27-API-001 (slice 6: a POST /api/controls/pause with no JSON body answers 500 and does not pause).

Detail for every id (what was tried, the exact source lines) is in the slice notes, C:/Users/jackc/AppData/Local/Temp/claude/s/711565351850/scratchpad/27-24-slices.md, under each slice's "Not-reachable candidates".
