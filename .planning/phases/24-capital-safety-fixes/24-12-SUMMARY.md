---
phase: 24-capital-safety-fixes
plan: 12
subsystem: tx-fees-and-settle
tags: [ethers, flashbots, bloxroute, eip-1559, nonce-lock, replacement-bid, d-57, d-58]
status: complete

requires:
  - phase: 24-05
    provides: "nonce lock lending primitive (lendToPriority, takeoverGrant, whenYieldRequested, priorityWaiterOps), ticket promotion, antiRugUpgradeRequested / whenAntiRugUpgradeRequested, RPC_TIMEOUT_MS bounds"
  - phase: 24-10
    provides: "buy intents with onSigned, the takeover hash tag, preempted-by-antirug resolution reason, claim and reservation release"
  - phase: 24-11
    provides: "floorFromQuote, claimBuy, the buy pipeline the fee model prices"
provides:
  - "latestFeeMarket(ctx) (eip1559 real base fee / legacy gasPrice), fail closed"
  - "one gas basis (maxGasLimit) for buy caps and sell reserves; a complete exit reserve (sell tip ceiling, Base L1 fee)"
  - "leg-aware strategies ('buy' | 'sell' | 'antirug-sell'); MEV_MAX_PRIORITY_FEE_GWEI and MEV_PRIORITY_FEE_STEP_GWEI deleted"
  - "per-chain total gas-price ceilings (routine and anti-rug) with CROSS_KEY_RULES (anti-rug >= 1.125 x routine); per-chain tip floor and step"
  - "replacementBid (one rule, +12.5% both fields / legacy gasPrice, takeover mode)"
  - "settleUnderLock (src/utils/txSettle.ts): bounded settle, same-nonce replacement, stuck-wallet quarantine (GET /api/health stuckWallets), the D-57/D-58 takeover"
  - "takers: passthrough, Flashbots (bundle on the lent nonce), bloXroute (relay transaction on the lent nonce), and the public route for exit approvals and fallback sells on every chain"
  - "every public wait inside withNonceLock (passthrough buy, deliberate public buy, exit approvals, public fallback sell) goes through settleUnderLock"
affects: [24-13, 24-14, 24-15, 24-16, 24-17, 24-18, 24-19]

actuals:
  tokens: 179534
  tasks: 12
  commits: 57
plan_head_before: 4634e75fd08a6731db882b47b4f14f4e28b91e73
plan_head_after: 1b9c2905355b110aafeeb48f2e323caef862f89b

tech-stack:
  added: []
  patterns:
    - "Every public transaction sent inside withNonceLock settles through settleUnderLock; nothing awaits an ethers wait()"
    - "A signing nonce is never read through ethers' 250 ms request cache (freshNonce on every attempt)"
    - "A takeover grant is read as the first statement of every exit acquisition body"
    - "Unit files that stub contracts model an exit public send's settle by its stub wait() (test/helpers/exitSettleStub.ts)"

key-files:
  created:
    - src/utils/txSettle.ts
    - test/realpath/txSettle.test.ts
    - test/helpers/exitSettleStub.ts
    - test/helpers/strategyChain.ts
    - test/realpath/triage/fixtures/AUD-TX-002-two-tokens.ts
  modified:
    - src/utils/mevStrategies/reconciliation.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/utils/mevStrategies/passthrough.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/txManager.ts
    - src/utils/nonceAuthority.ts
    - src/utils/envNumber.ts
    - src/exitEngine.ts
    - src/bot.ts
    - src/chainRegistry.ts
    - src/preflight.ts
    - src/config.ts
    - src/api/routes/health.ts
    - test/realpath/triage/AUD-TX-002.test.ts

key-decisions:
  - "D-67 (executor 1, OD-55): a total gas-price ceiling CLAMPS every fee field and REFUSES only when the base fee (legacy: gas price) alone is above it"
  - "D-68 (operator): lean reading, one flip gate per plan, AC-10 at wave gates, decide-or-stop"
  - "D-69 (operator): one redo of the unpushed takeover commit 52ff220 as 136a6de (one test title made plain text)"
  - "The settle helper polls at most every 4 s (ethers' old wait cadence), so an exit never notices its receipt later than before"
  - "Every attempt's nonce is read past ethers' 250 ms cache, so no op signs on a nonce a takeover or a previous send just consumed"
  - "An exit's public transaction (approval, fallback sell) taken over on a lent or due nonce goes through the public route on every chain (BroadcastHandle.publicRoute)"

patterns-established:
  - "Takeover taker contract: pinned nonce, replacementBid takeover floor under the anti-rug ceiling, hash recorded through the grant before any send, grant settled taken only on its own receipt, lost-race re-signs on the next nonce"

requirements-completed: [CAP-10, CAP-11, CAP-17]

coverage:
  - id: D1
    description: "Fee model: real base fee, one gas basis, full exit reserve, leg-aware strategies, total ceilings, per-chain tip schedule, valid replacement bids, legacy Flashbots fee, fresh deadline per buy attempt (AUD-TX-007, -027, -021, -010, -019, -016, -018, -030, AUD-BUY-018)"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "scripts/revert-proof.ts records proofs/wave-B/{AUD-TX-007,AUD-TX-027,AUD-TX-021,AUD-TX-010,AUD-TX-019,AUD-TX-016,AUD-TX-018,AUD-TX-030,AUD-BUY-018}.json (PROOF VALID)"
        status: pass
      - kind: integration
        ref: "wave-gate.sh A full railed suite 2140/2140 (run vpu-20261118T195302-21788-5f6692)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Bounded settle and the D-57/D-58 takeover on the passthrough buy (AUD-TX-002)"
    requirement: CAP-10
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-002.test.ts (6 fixedBug claims); proofs/wave-B/AUD-TX-002.json PROOF VALID"
        status: pass
    human_judgment: false
  - id: D3
    description: "The deliberate public buy settles through the helper; a Flashbots bundle takes its settling nonce over on ETH (AUD-BUY-025)"
    requirement: CAP-10
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-002.test.ts#antirug-waits-behind-ceiling-stuck-deliberate-buy, #deliberate-public-wait-holds-wallet-lock; proofs/wave-B/AUD-BUY-025.json PROOF VALID"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every exit public transaction settles through the helper; same-token approval takeover, routine fallback cancel not counted, bloXroute taker; exit wait errors classified (AUD-EXIT-009, AUD-EXIT-010)"
    requirement: CAP-11
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-002.test.ts (AUD-EXIT-009 claims, bloXroute and public-route cases); test/realpath/triage/AUD-EXIT-010.test.ts; proofs/wave-B/AUD-EXIT-009.json and AUD-EXIT-010.json PROOF VALID"
        status: pass
    human_judgment: false
  - id: D5
    description: "Per-chain gas ceilings and tip floor/step defaults for BSC, Base and Arbitrum (ETH defaults are the plan's)"
    verification: []
    human_judgment: true
    rationale: "Money settings chosen by the executors; the operator must confirm the non-ETH values before those chains are enabled (and the ETH ceilings at R10)."

duration: "about 31.9 h wall clock across eight executor sessions (including a PC sleep 2026-11-17 08:49-18:17 local and the gaps between sessions)"
completed: 2026-11-18
---

# Phase 24 Plan 12: Fee Model and Bounded Settle with the D-57/D-58 Takeover Summary

**A leg-aware fee model priced on the real base fee with per-chain total ceilings and one replacement-bid rule, and one bounded settle helper for every public transaction inside the wallet lock, in which a queued anti-rug sell takes over the nonce of a settling buy, approval or fallback sell (passthrough, Flashbots bundle, bloXroute relay, or the public route) instead of waiting behind it. 13 findings fixed, each proven at its own commit.**

census-locked-after-passthrough=12

## Performance

- **Duration:** about 31.9 h wall clock, eight executor sessions (the first started 2026-11-17T12:13:42Z; this, the eighth, ran 2026-11-18 about 18:35 to 20:10 UTC)
- **Started:** 2026-11-17T12:13:42Z
- **Completed:** 2026-11-18T20:03:51Z
- **Tasks:** 12 of 12
- **Files modified:** 171 in 4634e75..1b9c290 (112 outside .planning/)
- **Commits:** 57 in 4634e75..1b9c290, of which 5 are orchestrator docs commits (11572af, 36a4815, a918381, 2dedbea, 77d16e0)

## Findings fixed (13, counted from the Fixes: lines of 4634e75..HEAD)

| Finding | Fix commit(s) | Proof record (provedAt) | Proof result |
|---|---|---|---|
| AUD-TX-007 | a57e082 | 5e0ad34 (a57e082) | PROOF VALID |
| AUD-TX-027 | c48b7aa | 6efa64c (c48b7aa) | PROOF VALID |
| AUD-TX-021 | 09b8f9f | df614e2 (09b8f9f) | PROOF VALID |
| AUD-TX-010 | 52241b8 | a893add (52241b8) | PROOF VALID |
| AUD-TX-019 | 5eb04cf | c762571 (5eb04cf) | PROOF VALID |
| AUD-TX-016 | 9ba6384 | 8796a9f (9ba6384) | PROOF VALID |
| AUD-TX-018 | d142214 | a831f95 (d142214) | PROOF VALID |
| AUD-TX-030 | 018740a | 20e1a1d (018740a) | PROOF VALID |
| AUD-BUY-018 | b85880f | 2c733da (b85880f) | PROOF VALID |
| AUD-TX-002 | 57cb7bb + 136a6de (adjacent) | b316477 (136a6de) | PROOF VALID, 6 claims |
| AUD-BUY-025 | d237cb3 | 7bf2014 (d237cb3) | PROOF VALID, 2 claims |
| AUD-EXIT-009 | 225c871 | bf649a3 (225c871) | PROOF VALID, 3 claims |
| AUD-EXIT-010 | 225c871 | 1b9c290 (225c871) | PROOF VALID, 2 claims |

Every proof: RED twice with the finding's fix reversed at its own last fix commit, every failure on its labelled assertion (unlabelled []), GREEN twice, wrapper verdict untouched, ledger ok; `revert-proof.ts --validate` prints PROOF VALID. replacementBid was CREATED by Task 7 (AUD-TX-018, which 24-03 had confirmed); Task 10 added its takeover mode.

## Accomplishments

- Tasks 1-9 (executors 1 and 2): latestFeeMarket on the configured fee market (fail closed); buys capped at and sells reserved at maxGasLimit; the exit reserve counts the sell tip ceiling and the Base L1 data fee; strategies priced by leg; per-chain routine and anti-rug total ceilings (CROSS_KEY_RULES evaluated at boot); per-chain tip floor and step; every same-nonce retry a valid replacement bid (replacementBid); the Flashbots legacy branch sends the clamped fee; each buy attempt rebuilt with its own deadline.
- Task 10 (executors 3-7): AUD-EXIT-010 RED first; the refactor settleUnderLock with stuck-wallet marks and PUBLIC_TX_WAIT_MS; the passthrough settle (57cb7bb) and the D-57/D-58 takeover (136a6de) as adjacent commits; GET /api/health stuckWallets; KP-takeover.
- Task 11 (this session, d237cb3): executeDeliberateBuy's public leg settles through settleUnderLock (takeover -> NONCE_LOCK_PREEMPTED via nonce-takeover, reported not done, no trades row, not retried; status 0 throws as wait() did; a nonce consumed by another transaction fails closed with an alert); the Flashbots taker (bundle transaction on the lent nonce, takeover floor, hash recorded before the relay sees it; a missed bundle leaves the grant unsettled; a lost race re-signs on the next nonce).
- Task 12 (this session, 225c871): every exit public transaction inside withNonceLock settles through settleExitSend over settleUnderLock (ensureApproval for both full-exit and both partial-sell approval wraps, the public fallback approval and sell); preempted-by-antirug is not a failed exit; antirug-takeover-due takes the routine exit's own stuck approval or fallback sell over (D-57 same-token approval); the bloXroute taker; public-route takeover of exit public transactions on every chain; AUD-EXIT-010's classification (repriced copy is our sell, status 0 recorded naming its hash).

## Converted exit wait sites (Task 12 acceptance: no exit wait inside withNonceLock calls .wait( directly)

`grep -n "\.wait(" src/exitEngine.ts` finds only a comment. Converted: ensureApproval (reached from fullSellLocked's V3 and V2 approval wraps and executePartialSell's V3 and V2 approval wraps), executePublicFallbackSell's approval, executePublicFallbackSell's swap. The partial sell's swap and the private sell go through the strategies (passthrough settles through settleUnderLock since 57cb7bb). src/utils/exitWatchdog.ts needed no change: it never awaits the op past its budget, and the op now ends because each wait in it is bounded. Note (from executor 3): the plan's "private-path wait in reconciliation.ts:557" no longer existed; only passthrough.ts had a wait.

## Gates (this session, all on Node 22.16.0)

- **Flip gate** `check-knownbug-flips.ts --head --since 4634e75`: FLIPS OK named=AUD-BUY-018, AUD-BUY-025, AUD-EXIT-009, AUD-EXIT-010, AUD-TX-002, AUD-TX-007, AUD-TX-010, AUD-TX-016, AUD-TX-018, AUD-TX-019, AUD-TX-021, AUD-TX-027, AUD-TX-030; flipped= (none unnamed); run vpu-20261118T194840-1536-d07560, verdict untouched, ledger ok.
- **End gate** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>` at HEAD 1b9c290 (outdir C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/c7/gate-A, GATE-RESULT.json sha256 prefix 53d427443131c3db): **GATE_FAIL=0**; 289 test files, 2140/2140 passed, 0 failed, 0 skipped (unit 126 files 1184, integration 35 files 268, realpath 128 files 688); 0 unhandled errors; verify-prod-untouched verdict untouched, manifest equal, ledger ok, run vpu-20261118T195302-21788-5f6692, nonLoopbackAllowed 0, telegramAllowed 0; tsc x3 ok; check-recordings-compared ok; both mock gates ok; census ok; red-proof-conversions --check-manifest ok; check-commit-taxonomy ok; check.ts --stage triage PASS (fail 0, pending 0); --stage phase24 --through-wave A PASS (fail 0, pending 40); src/scripts/dashboard clean. Only docs commits follow it.
- check.ts --stage partial PASS and --stage consolidation PASS (fail 0, pending 0) at 1b9c290.
- Census: 24 signing sites, locked 12, unlocked 12, unknown 0, floor 22, 0 problems (equal to census-locked-after-passthrough=12; no new signing site in Tasks 11-12). The three new census exclusions are view reads and a populateTransaction in executePublicFallbackSell's rebuildAntiRug.
- Recordings guard: 154 files scanned, no violation.
- Diagnosed, not an anomaly: the flip gate and every full realpath run print "VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token": test/realpath/recordingsGuard.test.ts sets the switch to a non-token value around its own temp-directory cases (lines 404-414) to prove the recorder refuses to write.

## Timing (full run of the end gate)

New and changed tests of this session against their limits: AUD-TX-002.test.ts cases at most 3.0 s (limit 15 s); txSettle.test.ts at most 3.6 s (own 60 s limits); AUD-EXIT-010 claims 23.4 s and 19.2 s (own 120 s limits); AUD-EXIT-011 (24-16's test, whose approval settle path Task 12 changed) 40.0 s (own 240 s limit). Alone: the Task 11 cases 0.37-0.77 s, the Task 12 cases 0.5-1.5 s, the AUD-EXIT-010 claims 5.8-7.8 s. No test needed a new limit.

## Mutation REDs (plain cases; each applied to the working tree, run, and restored from a backup)

Task 11 (this session):
- M-D1 "executeDeliberateBuy maps preempted-by-antirug to success" (named in the plan): antirug-waits-behind-ceiling-stuck-deliberate-buy RED on its label (deliberateOutcome 'landed').
- M-D2 "a not-landed private takeover attempt settles the grant taken" (named): missed-takeover-bundle case RED (the grant came back 'taken', line 1080).
- M-D3 "the deliberate public leg waits with no bound (stx.wait())": stuck-then-replaced case RED (no replacement in the window).
Task 12 (this session):
- M-E1 "settleUnderLock ignores antiRugUpgraded" (named): antirug-waits-behind-own-stuck-approval RED on its label.
- M-E2 "the exit maps preempted-by-antirug to a failed exit" (named): antirug-waits-behind-stuck-routine-fallback RED on its label.
- M-E3 "bloxroute.ts ignores the strategy's takeover input" (named): the bloXroute case RED (T's sell is relayed on U's nonce at its normal bid without recording its hash, so U's settle sees an unknown consumer and U's routine attempt is not preempted-by-antirug; line 1368).
- M-E4 "Task 10's tx.takeover.not-wired branch restored": public-route approval case RED (the approval is signed at nonce 2, not the stuck nonce).
- M-E4b "the takeover uses the chain's own strategy (no publicRoute)": public-route approval case RED (the approval goes as a bundle, not a public transaction).
- M-E5 "the attempt nonce is read through ethers' cache": public-route approval case RED (the anti-rug sell signs on the consumed nonce 1).
The proofs of AUD-BUY-025, AUD-EXIT-009 and AUD-EXIT-010 are the REDs of their labelled claims at the fix reversal.
Earlier sessions (carried): executor 1 T1-M1..M3, T2-M1, T3-M1, T4-M1, T5-M1..M5 (T5-M1/M2 are the boot cases' RED); executor 2 T6-M1, T7-M1, T9-M1; executor 7 (mut-c6-RESULTS.txt): TS-M1..TS-M9, X-P1/X-P1b, X-P2, X-P3, KP-M1, D58-M1 (both below-ceiling claims fail, the three ceiling-stuck claims pass), PRE (the five takeover claims fail on their labels against the pre-takeover tree). All RED as they should be; two test holes found and closed in 39e746d.

## Decisions Made

- **D-67 (executor 1, OD-55; an executor decision of the kind D-68 item 4 covers):** a total gas-price ceiling clamps every fee field (maxFeePerGas to it, the tip to at most it, legacy gasPrice to it) and refuses the attempt (mev.fee.total-ceiling, alerted with the knob name) only when the base fee (legacy: gas price) alone is above the leg's ceiling. The literal "refuse when 2 x base + tip exceeds the ceiling" would refuse sends far below it and makes the plan's own anti-rug claim impossible.
- **D-68 (operator, 2026-11-17):** lean start-up reading, the flip gate once per plan, AC-10 repeat runs at the wave gates, decide-or-stop (recorded in 24-CONTEXT.md and 24-FIX-PROTOCOL.md by 8e9f2b7).
- **D-69 (operator, 2026-11-18):** exactly one redo of the unpushed takeover commit 52ff220 as 136a6de (one it() title made a plain string literal, same words; `git diff 52ff220 136a6de` is one line), recorded in 2d324d8 and .planning/audit/reviews/TX002-REDO-REVIEW-01.json.
- Executor 1 (D-68 item 4 / Rule 2): the two wallet-signed public sends (exit public fallback sell, deliberate public buy) also get the ceiling via publicFeeOverrides; approvals left for 24-16 (D-31); CROSS_KEY_RULES has the signature check(env, prefix) (the prefix is needed per chain); test fixtures that use ETH-sized mock fees on other chains use nonBinding(chain).
- Executor 2: MEV_PRIORITY_FEE_STEP_GWEI deleted (no alias, AC-69); six recordings carried AUD-TX-016, not five, all re-recorded; replacementBid applies to the public and relayed strategies, not Flashbots (bundles are not mempool replacements); a replacement's tip cap is the leg's tip ceiling or the lower affordability bound; the per-attempt rebuild is limited to buys (exit sells keep one build; AUD-TX-029's test pins one sell deadline).
- Executor 3: AUD-EXIT-010 claim 1's observed shape is "the wait never ends" (ethers 6.16 ContractTransactionResponse is not replaceable), not the plan's "generic catch"; PUBLIC_TX_WAIT_MS landed in the refactor commit (env matrix unchanged); settleUnderLock takes the signer as an explicit parameter so the census ties it to the caller's lock.
- Executor 5: the takeover approval and fallback-swap takeover go through the strategy so their hash is durable before broadcast; the preempted buy's intent is resolved by the existing chain-truth decision (decideIntent, live and at boot), one owner; tx.stuck.antirug-blocked is rate-limited per waiting op name (the waiting exit's token is named by its own watchdog alert); settleUnderLock without a lock scope lends nothing; ensureApproval took flat parameters for the census; the stuck mark always carries ownerOp and takeoverBlocked.
- Executor 6: the legacy takeover claims run on a BSC scenario whose loaded chain config is set to the passthrough strategy (no template routes a legacy chain through passthrough; no bot code changed for tests); the claims' ETH_ ceiling keys are the BASE_/BSC_ keys of the chains they run on; the two-token fixture puts U on the chain's V2 DEX of a V3 scenario; the unreplaceable claim swaps roles; claimReleased and reservationCounted read through canSnipe and a second detection; KP-takeover runs in process.
- **This session (D-68 item 4):**
  - Task 11: the deliberate buy's AUD-BUY-025 claim runs one ETH V2 token T (a held position plus a deliberate buy of more T, an operator adding to a position) with T's router allowance in place, so the anti-rug exit's first transaction is its sell bundle, the plan's realistic pairing. The missed-bundle case's "next attempt" is a second anti-rug dispatch (standing in for 24-19's D-40 retry), because the anti-rug private budget is one attempt and the first dispatch's watchdog ends at 60 s.
  - Task 11: the deliberate public leg's status-0 receipt throws (as ethers' wait() did) and a nonce consumed by a transaction that is not ours fails closed with an alert, no trades row.
  - Task 12: one commit fixes AUD-EXIT-009 and AUD-EXIT-010: converting the fallback sell's wait to the settle helper is what makes both AUD-EXIT-010 claims pass (the plan allows it: "If this commit also makes AUD-EXIT-010's claims pass").
  - Task 12: an upgraded routine exit's own takeover (antirug-takeover-due) stops instead of re-signing when its stuck transaction mined first (TakeoverInput.stopOnLostRace, TakeoverLostRaceError): that transaction did what the takeover would have done, and a re-signed approval would be a wasted transaction and a re-signed sell would sell nothing.
  - Task 12: the settle helper polls at most every 4 s (was min(block time, 12 s)): ethers' old wait() cadence, so an exit approval or fallback sell never notices its receipt later than before (on ETH a 12 s poll added up to 8 s to every exit, the anti-rug one under its 60 s watchdog included). Base 2 s and BSC 3 s unchanged. Found when AUD-EXIT-011's 10 s receipt-hold window missed the 12 s poll.
- Census line and per-chain defaults: see the frontmatter coverage D5 and User Setup Required.

## Deviations from Plan

### Auto-fixed Issues (this session)

**1. [Rule 2 - Missing critical] Public-route takeover of exit public transactions on Flashbots and bloXroute chains**
- **Found during:** Task 11 (design of the ETH taker)
- **Issue:** Task 10's sendAsTakeover left the grant unsettled on any chain other than passthrough (tx.takeover.not-wired) and then signed the approval or fallback sell normally at the node's pending nonce while the lock was lent: on ETH or BSC an anti-rug exit with a short allowance, lent a settling nonce, would sign its approval behind the stuck nonce.
- **Fix:** exit public transactions under a lent or due grant take the nonce over through the public route on every chain (BroadcastHandle.publicRoute; sendTxWithRetry uses the passthrough strategy, with ctx itself passed so the census still proves the lock).
- **Files modified:** src/exitEngine.ts, src/utils/txManager.ts, src/utils/mevStrategies/types.ts
- **Verification:** new plain case "public-route approval takeover on the Flashbots-strategy ETH chain" passes; RED under M-E4 and M-E4b.
- **Committed in:** 225c871

**2. [Rule 1 - Bug] A signing nonce served from ethers' 250 ms request cache after a takeover**
- **Found during:** Task 12 (the public-route approval case)
- **Issue:** the settle helper returns at a transaction's first receipt, so the next signing op can start within 250 ms of a nonce read taken just before that transaction mined; the shared loop's attempt nonce read was cached and gave back the consumed nonce. Observed: after the takeover approval mined at nonce 1, the anti-rug sell bundle was signed at nonce 1, a bundle that can never land, which the shared reconcile reads as landed-not-ours, so the anti-rug exit would fail safe without selling. Rare on ETH (a block landing between the settle's nonce read and its receipt read), frequent on fast chains. Introduced by this plan's settle design (Task 10).
- **Fix:** every attempt's nonce is read with freshNonce() (a raw JSON-RPC read past the cache; 24-05's step-aside rule widened to every attempt).
- **Files modified:** src/utils/mevStrategies/reconciliation.ts (and test/unit/mevStrategies/gasMultiplier.test.ts, whose stub send now answers eth_getTransactionCount)
- **Verification:** public-route approval case passes; RED under M-E5; full suites green; 16 recordings re-recorded and classified (below).
- **Committed in:** 225c871

**3. [Rule 1 - Test] The converted approval-wait claim kept a counterpart for its sell-lock pin**
- **Found during:** Task 12 (AC-68 review of the conversion)
- **Issue:** the buggy-shape pin "the token's sell lock stays held" had no counterpart in the first draft.
- **Fix:** the converted test drives the exit to completion and asserts the sell lock is free and the position sold.
- **Committed in:** 225c871

**4. [Rule 3 - Blocking] Exit unit tests stubbed the approval and fallback wait()**
- **Found during:** Task 12
- **Issue:** seven exit unit files' stub chains never mine, so the real settle helper (correctly) keeps waiting; a blanket "nonce-consumed" stub turned every exit send into an error.
- **Fix:** test/helpers/exitSettleStub.ts models each exit public send's settle by its stub wait() (resolved -> mined under the send's hash, status 0 -> reverted, rejection propagates); every other settle keeps the file's handling; every assertion kept. Three deliberate-buy unit files got the same modelling for the public buy (Task 11).
- **Committed in:** d237cb3, 225c871

**5. [Rule 1 - Test] Recordings re-recorded in the fix commit (AC-50)**
- 16 recordings re-recorded in 225c871, classified line by line against HEAD with `at` ignored: each Flashbots V2/V3 exit scenario gains one tx.settle.settled line for its exit approval; bloxroute-v2-buy, bloxroute-v3-buy, public-v2-buy, public-v3-buy change only urgency_start_ts by 10 ms (the fresh nonce read); bloxroute-full-sell and public-full-sell gain the approval's settle line and their sell goes out one block earlier, so only its swap-deadline word (1-2 s earlier), hash, block and timestamp differ, and public-full-sell has one stop-loss poll fewer. Amounts, paths, recipients and every fee field unchanged. No SUSPECT tag named AUD-BUY-025, AUD-EXIT-009 or AUD-EXIT-010.

### Carried from earlier sessions
- Executor 1 (Rule 2): publicFeeOverrides on the two wallet-signed public sends (see Decisions).
- Executor 3: TESTI.json re-audit rows for test/.env.test (8fc1620, 58264ff): check.ts --stage partial failed without them; every later test/.env.test change needs a row (none in this session).
- Executor 7 (Rule 1, fixed in 39e746d): the lend case did not pin the wake; a taker's post-sign lost race had no test (a mis-read would take the buy's receipt as the exit's landed sell). The plan's named mutation for the real-exit lost-race case targets code that case does not reach; its real guard (pre-sign consumed-nonce check) is RED under X-P1b, and the named code is guarded by TS-M9.
- Executor 7: AUD-TESTI-035's missing AC-34 sweep row (from bd4f39e) added in 076a0a6.

**Total deviations (this session):** 5 auto-fixed (1 missing critical, 2 bugs in this plan's own code paths, 2 test-side). **Impact on plan:** each was needed for the D-57/D-58 takeover to hold on ETH and BSC and for the plan's exit claims to be honest; no scope beyond the plan's findings.

## New findings registered (graded under the operator's standing instruction of 2026-11-11: "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading")

- **AUD-TESTI-035** (bd4f39e; candidate, S3, capital none, owner Phase 29): test/unit/rails/dotenvSrcSkip.test.ts case (f) failed once in a unit+integration run (failure text lost to an output filter); 60 reruns passed (30 alone, 30 five at a time); the run's ledger kinds match passing runs. No rail file touched. Flag for 24-15's AC-10 repeat.
- **AUD-TESTI-036** (076a0a6; candidate, S3, capital none, owner Phase 29): at 58264ff AUD-BUY-001's restarted bot's stop-loss exit stopped after its balanceOf read; the only step between that read and the allowance read is the approval's withNonceLock acquisition, so the exit did not get the wallet lock in the window; the holder was not established.
- No severity changes this plan.

## Orchestrator items (carried)

- (a) AUD-TESTI-035 above.
- (b) The shared retry helper's own alerts (ceiling hit, unaffordable and so on) reach no one, because the strategies give it no alert channel: covered by the existing AUD-TX-017 (confirmed S3, not in the population, recommendation Phase 29). Tasks 10-12's text does not cover those alerts, so they are left to its owner. Every settle-helper alert uses a real channel (sendCtxAlert / the send's finality alert).

## Limits relied on

None of AUD-BUY-016 (fixed in 24-11), AUD-ANTIRUG-025 (fixed in 24-07) or AUD-TX-028 (the lost-race case holds one eth_getTransactionCount briefly and releases it right after mining the buy) shaped a result here.

## New and converted test files (for 24-15's AC-10 repeat run)

New: test/realpath/txSettle.test.ts, test/realpath/triage/AUD-EXIT-010.test.ts, AUD-TX-010.test.ts, AUD-TX-016.test.ts, AUD-TX-019.test.ts, AUD-TX-021.test.ts, AUD-TX-027.test.ts, AUD-BUY-018.test.ts, test/realpath/triage/fixtures/AUD-TX-002-two-tokens.ts, test/unit/mevStrategies/replacementBid.test.ts, attemptRequest.test.ts, gasPriceCeiling.test.ts, test/helpers/strategyChain.ts, test/helpers/exitSettleStub.ts.
Converted or changed: test/realpath/triage/AUD-TX-002.test.ts (Task 10: 6 claims + 3 plain cases; Task 11: 2 claims + 2 plain cases; Task 12: 3 claims + 2 plain cases; driver rules), AUD-TX-007.test.ts, AUD-TX-018.test.ts (+1 legacy case), AUD-TX-029.test.ts, test/realpath/scenarios/riskAndFees.test.ts (AUD-TX-030 claim), test/realpath/scenarios/otherRoutes.test.ts, test/realpath/harness.test.ts (4 cases), test/realpath/buyIntentKillPoints.test.ts (KP-takeover), test/realpath/ordering/boot.test.ts, test/realpath/triage/AUD-EXIT-017.test.ts, test/realpath/triage/AUD-BUY-001.test.ts (setup facts), test/realpath/triage/fixtures/AUD-EXIT-002-position.ts, test/integration/api/health.test.ts, test/unit/bot/deliberateBuyArmMonitoring.test.ts, noDoubleBuyReconcile.test.ts, deliberateBuyAffordability.test.ts, test/unit/exitEngine/attemptBudget.test.ts, noDoubleSellReconcile.test.ts, antiRugReason.test.ts, exitInclusionLadder.test.ts, exitWorkerRealPath.test.ts, failedExitBalanceTruth.test.ts, opEnrichment.test.ts, partialSellDecoupled.test.ts, test/unit/exitEngineSell.test.ts, test/unit/mevStrategies/inclusionReconciliation.test.ts, gasMultiplier.test.ts, test/unit/envExampleSpecs.test.ts.

## Issues Encountered

- a57e082 (executor 1) and d472c5c (executor 6) lack the Co-Authored-By / Claude-Session lines; not amended, by rule.
- Executor 5 made one throwaway commit with `git add -A` and `--no-verify` in a temporary detached worktree (no branch, removed) to test a patch split, against the template's rules; it changed nothing on the branch.
- Three agents (executors 3-5) committed nothing while holding the AUD-TX-002 work as patches; executor 6 split it into RED-first test commits per section 3.
- The first AUD-TX-002 proof failed only because a Phase 23 claim title was a template literal (revert-proof runs the whole file then); resolved by D-69. The AUD-BUY-025 and AUD-EXIT-009 titles were made plain beforehand (ff0bd35).
- Several long commands of this session were moved to the background by the harness after 180 s; each was waited on until its log showed completion; none was reported before it finished.

## User Setup Required

No external service configuration. Operator confirmations, before the named chains are enabled (also recorded in STATE.md Operating Notes):
- **Gas ceilings** (base fee + tip, routine / anti-rug): ETH 100 / 300 gwei (the plan's values, shown again at R10); BSC 20 / 60, Base 5 / 15, Arbitrum 5 / 15 gwei (executors' defaults, "confirm before enabling this chain"). Every default pair satisfies the boot rule anti-rug >= 1.125 x routine.
- **Tip floor / step:** ETH 1 / 1 gwei (unchanged); BSC 0.1 / 0.1, Base 0.01 / 0.01, Arbitrum 0.01 / 0.01 gwei (confirm before enabling).
- **Base exit reserve:** 500k gas x 25 gwei sell tip ceiling = 0.0125 ETH reserved against a 0.005 ETH Base snipe.
- **Base and Arbitrum public buys:** a snipe still unmined after PUBLIC_TX_WAIT_MS (60 s) is resent on the same nonce with the same calldata, whose 60 s swap deadline has passed, so the resend reverts on purpose: it frees the nonce like a cancel at the cost of one failed swap's gas, and the buy never lands late.
- **For 24-14:** MEV_MAX_PRIORITY_FEE_GWEI and MEV_PRIORITY_FEE_STEP_GWEI were deleted; 24-14's preflight should flag both as stale if the real .env still sets them (pointing at <PREFIX>_MAX_GAS_PRICE_GWEI / <PREFIX>_PRIORITY_FEE_STEP_GWEI).

## For later plans

- **For 24-13:** the deliberate public leg's settleUnderLock call takes no onSigned hook yet; 24-13 Task 1 passes its intent hook to that same call and adds the intent resolution and the claim and reservation release for a takeover-cancelled deliberate buy.
- **For 24-16:** approvals are still sent at the node's fee (no ceiling, D-31) and settle through settleExitSend; approve-at-buy can reuse the routine step-aside only for attempts with a waitUntilCannotLand, which a public settle has none of (the settle reacts to a takeover instead). Exit approvals stay public settles on every chain, so 24-16's private approval path must keep the taker contract (BroadcastHandle.takeover on its strategy).
- **For 24-17:** preempted-by-antirug reaches executeFullSell as ExitPreemptedByAntiRug and is not a failed exit (no exit_failed_held, no count, no breaker slot); 24-17 Task 5's handleNonClosingExit should take it with countsAsFailure false by name.
- **For 24-18:** TAKEOVER_ELIGIBLE_OPS gains operator.emergency-approve / operator.emergency-sell; the Flashbots, bloXroute and public-route takers already serve any eligible op.
- **For 24-19:** the missed-bundle case uses a second anti-rug dispatch as the stand-in for the D-40 retry.

## Next Phase Readiness

Plan 24-13 (deliberate buy inside the main bot) can start. Wave B (24-09..24-14) gates at 24-15, which runs AC-10 over the test files listed above and validates the 13 proof records of this plan.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-18*

## Self-Check: PASSED
