---
phase: 24-capital-safety-fixes
plan: 05
subsystem: nonce-lock-and-signing-path
tags: [nonce-lock, AsyncLocalStorage, priority-lane, flashbots, reorg, rpc-timeout, anti-rug, exit-engine, revert-proof, D-02, D-03, D-04, D-06, D-57, D-58]
status: complete

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-02: fixedBug, set-triage --phase 24, the flip gate, revert-proof.ts, envNumber.ts, wave-gate.sh; 24-03: FakeNode.reorg, AUD-TX-020 and AUD-EXIT-020 confirmed; 24-04: fork answers (none needed here)"
provides:
  - "src/utils/nonceAuthority.ts rebuilt: per-wallet holder + priority and routine FIFO queues, AsyncLocalStorage holder tracking (run(), never enterWith), NONCE_LOCK_REENTRANT throw, bounded waits (NONCE_LOCK_WAIT_MS 450000, NONCE_LOCK_PRIORITY_WAIT_MS 150000) that remove the waiter, AbortSignal give-up, atomic grant boundary, priority-first release, tickets with promote(), a real stepAside(), and the D-57 lending primitive (lendToPriority, takeoverGrant, whenYieldRequested, priorityWaiterOps, isActive; finishTakerTurn)"
  - "RPC_TIMEOUT_MS wired (buildHttpProvider, FetchRequest.timeout) and every relay request on the signing path bounded (AUD-TX-008)"
  - "wait() errors classified, repriced replacement read as our landing (AUD-TX-011); inclusion re-checked at <PREFIX>_CONFIRM_DEPTH (default 3) with onFinality repair of buys, sells, partial sells and the deliberate buy (AUD-TX-012, AUD-EXIT-020, AUD-TX-031)"
  - "budget-exhausted outcome (AUD-TX-029); native Flashbots confirmation reads the receipt status (AUD-TX-020); own bounded bundle wait, no library listener (AUD-TX-009)"
  - "anti-rug priority lane through nonceLockOptsForExit; buy escalation yields with NONCE_LOCK_PREEMPTED once its attempt can no longer land (AUD-TX-003)"
  - "same-token anti-rug upgrade (requestAntiRugUpgrade, sell-lock hand-off, position-level result), partial-sell yield, routine private sells step aside between attempts (AUD-EXIT-014)"
  - "exitManager antiRugUpgradeRequested / whenAntiRugUpgradeRequested (read by 24-12)"
affects: [24-06, 24-07, 24-08, 24-09, 24-10, 24-12, 24-13, 24-16, 24-17, 24-18, 24-19, 29]

actuals:
  tokens: 780486   # chars/4 over the whole plan diff 63c3821..e1ccd9e (162972 without the re-recorded golden masters)
  tasks: 7
  commits: 30
plan_head_before: 63c38215f2a351c9ef5a098b4bc901b0d2547f47
plan_head_after: e1ccd9e

tech-stack:
  added: []
  patterns:
    - "A lock-level mechanism a fix creates is guarded by plain real-path cases whose RED runs under named mutations are recorded in the SUMMARY; a case that reaches its assertion through code existing at the fix's parent is a labelled fixedBug claim the R2 proof runs"
    - "A waiter that must not run after its caller gave up is removed in one synchronous step by its timer or its abort, from whichever queue holds it; a grant marks it granted, clears its timer and detaches its abort listener in the same step"
    - "After a lock hand-over the next nonce is read with a raw JSON-RPC send, past ethers' 250 ms identical-request cache"
    - "Real-path observation windows are bounded (fake time) and read with outcome trackers, so pre-fix code yields a value, never a hang"

key-files:
  created:
    - src/utils/boundedRequest.ts
    - test/realpath/nonceLock.test.ts
    - test/realpath/triage/AUD-TX-008.test.ts
    - test/realpath/triage/AUD-TX-011.test.ts
    - test/realpath/triage/AUD-TX-012.test.ts
    - test/realpath/triage/AUD-TX-031.test.ts
    - test/unit/mevStrategies/waitPastTargetBlock.test.ts
    - .planning/audit/reviews/FLIP-REVIEW-01.json
    - .planning/audit/reviews/REORG-REVIEW-01.json
    - .planning/audit/reviews/BUNDLE-WAIT-REVIEW-01.json
    - .planning/audit/findings/AUD-TX-031.json
    - .planning/audit/findings/AUD-TESTI-031.json
  modified:
    - src/utils/nonceAuthority.ts
    - src/utils/exitManager.ts
    - src/exitEngine.ts
    - src/bot.ts
    - src/utils/mevStrategies/reconciliation.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/utils/mevStrategies/passthrough.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/txManager.ts
    - src/utils/provider.ts
    - src/utils/envNumber.ts
    - src/utils/db.ts
    - src/chainRegistry.ts
    - src/anti-rug/exitTrigger.ts
    - src/utils/exitWatchdog.ts
    - src/config.ts
    - .env.example
    - test/.env.test
    - scripts/red-proof-conversions.ts
    - test/realpath/triage/fixtures/AUD-API-001-dashboard-sell.ts
    - test/realpath/recordings/ (15 golden masters re-recorded for AUD-EXIT-020 / AUD-TX-020 timing; flashbots-v2-anti-rug header tag)
    - .planning/audit/inputs/phase24-population.json

key-decisions:
  - "Step-aside nonce rule (D-03): after a routine private sell steps aside, the next nonce is re-read uncached, the previous hash is reconciled once more (a receipt is reported), and with no receipt the sell continues at the re-read nonce; the plan's literal 'the nonce-advanced branch reconciles without resubmitting' would end every stepped-aside sell with a false landed-not-ours alarm and skip its public fallback, contradicting D-03's 'then the routine sell continues'"
  - "A routine sell does not step aside after its last attempt: its escalation ends at once and the decided attempt is cleared from the no-double-sell guard's handle"
  - "AUD-EXIT-020 contingency fired (fixed here, moved to wave A); AUD-ANTIRUG-004 contingency did not fire (AUD-ANTIRUG-004 closes in 24-19)"
  - "AUD-TX-020 was confirmed by 24-03 and is fixed here"
  - "Operator rulings FLIP-REVIEW-01 (AUD-TX-006 stays in Phase 29), REORG-REVIEW-01 (AUD-TX-031 fixed here; a reorged-out sell row is removed, not marked failed), BUNDLE-WAIT-REVIEW-01 (keep today's bundle-wait timing)"
  - "Registered AUD-TX-031 (S3, EXPOSURE, OD-54/D-04, fixed here) and AUD-TESTI-031 (S4, test quality, Phase 29)"

patterns-established:
  - "Lock-level promotion and lending cases each carry a named-mutation RED"
  - "A test op that must queue behind a lock holder is queued from outside the holder's call chain (inside it, the ALS store makes it a re-entrant acquire)"

requirements-completed: [CAP-10, CAP-11, CAP-05]

coverage:
  - id: D1
    description: "Nested same-wallet acquire throws NONCE_LOCK_REENTRANT (AUD-TX-001), proven at e01932b"
    requirement: CAP-10
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-001.test.ts#nested-acquire-never-settles, detached-acquire-during-hold"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every RPC and relay call on the signing path bounded by RPC_TIMEOUT_MS (AUD-TX-008)"
    requirement: CAP-11
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-008.test.ts#rpc-call-unbounded-inside-lock, relay-call-unbounded"
        status: pass
    human_judgment: false
  - id: D3
    description: "Classified wait outcomes and the confirmation-depth re-check with state repair (AUD-TX-011, AUD-TX-012, AUD-EXIT-020, AUD-TX-031)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-011.test.ts, AUD-TX-012.test.ts, AUD-EXIT-020.test.ts, AUD-TX-031.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Budget-exhausted outcome (AUD-TX-029) and receipt-status native confirmation (AUD-TX-020)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-029.test.ts, AUD-TX-020.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "Flashbots bundle wait without the library listener; the crash child has no unhandledRejection listener (AUD-TX-009)"
    requirement: CAP-05
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-009.test.ts"
        status: pass
    human_judgment: false
  - id: D6
    description: "Bounded lock waits, abandoned callers, the grant boundary and the anti-rug priority lane (AUD-TX-003; AC-22, AC-23, AC-24)"
    requirement: CAP-11
    verification:
      - kind: integration
        ref: "test/realpath/nonceLock.test.ts (AC-22, AC-23, grant boundary, AC-24), test/realpath/triage/AUD-TX-003.test.ts"
        status: pass
    human_judgment: false
  - id: D7
    description: "Same-token anti-rug upgrade, queued-exit promotion, partial yield, position-level dispatch result, routine step-aside (AUD-EXIT-014; AC-40)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-EXIT-014.test.ts (5 claims, 2 plain cases), test/realpath/nonceLock.test.ts (p1)-(p5), step-aside cases"
        status: pass
    human_judgment: false
  - id: D8
    description: "D-57 lending primitive and the upgrade-flag readers (no caller yet; 24-12 builds the takeover)"
    verification:
      - kind: integration
        ref: "test/realpath/nonceLock.test.ts (i)-(xi)"
        status: pass
    human_judgment: false

duration: about 7 h 55 min wall clock (2026-11-15T18:39Z to 2026-11-16T02:34Z, eight agents)
completed: 2026-11-16
---

# Phase 24 Plan 05: Nonce lock, signing-path bounds and the same-token anti-rug upgrade Summary

**The wallet nonce lock was rebuilt on AsyncLocalStorage with a re-entrancy throw, bounded waits that drop the waiter, an anti-rug priority lane, ticket promotion, step-aside and a D-57 lending primitive. Every RPC and relay call is bounded, wait outcomes are classified, inclusions are re-checked at depth with records repaired after a reorg, and an anti-rug exit now upgrades the same token's in-flight routine exit instead of being refused. Twelve findings are fixed, each proven RED then GREEN at its own last fix commit.**

## Performance

- **Duration:** about 7 h 55 min wall clock (eight agents; no operator wait counted separately)
- **Started:** 2026-11-15T18:39:34Z
- **Completed:** 2026-11-16T02:34Z
- **Tasks:** 7 of 7
- **Commits:** 30 before this SUMMARY (measured: `git rev-list --count 63c3821..e1ccd9e`)
- **Files changed:** 115 (8189 insertions, 2490 deletions), of them 91 under src/, scripts/, test/ and .env.example

## Findings fixed and their proofs

Every proof was run by this plan's agents with `scripts/revert-proof.ts <ID> --out` in its default worktree mode: RED twice on the labelled assertion(s) with that finding's src/scripts changes reversed at its own last fix commit, GREEN twice, no csb-proof worktree left. Each record re-validated at HEAD with `revert-proof.ts --validate` (`PROOF VALID`). The records are kept in the plan's scratch folder; per 24-FIX-PROTOCOL.md section 3 step 5 the committed proof files are written by the wave gate (24-08).

| Finding | Sev | Card / ruling | Fix commit(s) | provedAt | Result |
|---|---|---|---|---|---|
| AUD-TX-001 | S1 | OD-17 / D-02 | e01932b | e01932b | PROOF PASS, VALID (first proof of the phase: worktree mode, RED 3.9 s / 3.6 s, GREEN 3.9 s / 3.8 s per run) |
| AUD-TX-008 | S2 | OD-54 / D-04 | 7b8262d | 7b8262d | PASS, VALID |
| AUD-TX-011 | S3 | OD-54 / D-04 | 7ec5f4c | 7ec5f4c | PASS, VALID |
| AUD-TX-012 | S3 | OD-54 / D-04 | 351967f | 351967f | PASS, VALID (3 claims) |
| AUD-EXIT-020 | S3 | OD-42 / D-36 | 351967f, cf83cbb | cf83cbb | PASS, VALID (tests as committed at cf83cbb, so e4ab112 cannot affect it) |
| AUD-TX-029 | S3 | — / D-52 | 6289a6d | 6289a6d | PASS, VALID |
| AUD-TX-020 | S3 | OD-54 / D-04 | 35bc5dd | 35bc5dd | PASS, VALID |
| AUD-TX-031 | S3 | OD-54 / D-04 | c119d38 | c119d38 | PASS, VALID (5 claims) |
| AUD-TX-009 | S1 | OD-6 / D-01 | 4b7e6ad | 4b7e6ad | PASS, VALID |
| AUD-TX-003 | S1 | OD-17 / D-06, D-02 | 32973b0, de573c4 (consecutive) | de573c4 | PASS, VALID (2 claims) |
| AUD-EXIT-014 | S1 | OD-45 / D-03 | 86d0ab6 | 86d0ab6 | PASS, VALID (5 claims; RED 6.0 s twice, GREEN 5.8 / 5.9 s) |

The plan's ninth population finding count becomes twelve closed here: AUD-EXIT-020 by its contingency, AUD-TX-020 (confirmed by 24-03), and AUD-TX-031 (registered and ruled in this plan).

## Contingencies

- **AUD-EXIT-020 fired.** The AUD-TX-012 sell repair flipped AUD-EXIT-020's knownBug, so 351967f was redone under section 3 step 6 to name it; the rest of its fix (the close waits for the confirmation depth) landed as the very next commit, cf83cbb; 4c990f4 moved it from wave C to wave A. 24-17 Task 11 skips its AUD-EXIT-020 part.
- **AUD-ANTIRUG-004 did not fire.** The flip gate at 86d0ab6 read `FLIPS OK named=AUD-EXIT-014 flipped=`. AUD-ANTIRUG-004 closes in 24-19.
- **AUD-TX-020** was confirmed by 24-03 and is fixed (35bc5dd).

## Operator rulings recorded (verbatim; the option labels were the orchestrator's)

- **FLIP-REVIEW-01** (2026-11-15, commit 4530a46): the AUD-TX-008 fix flipped AUD-TX-006 (S3, card OD-56, Phase 29, off the AUD-TX-008 card OD-54). Selected option "Keep in Phase 29 (Recommended)": "AUD-TX-006 stays open and Phase 29 still owns it, so your earlier ruling stands. Its test holds the stats call for 10 s instead of 60 s, under the new 15 s limit, so it keeps proving the real remaining problem: the call still holds the wallet lock. The test change gets its own commit with the reason, and 24-05 continues at Task 3. Money: no trading change. Until Phase 29, an anti-rug sell waiting behind a buy can wait up to 15 s extra per attempt for this call. That wait used to be up to 300 s." The window change is 23fb2eb (test passes before and after the fix); the fix was re-committed under section 3 step 6 as 7b8262d (same message and tree as e08e02f): `FLIPS OK named=AUD-TX-008`.
- **REORG-REVIEW-01** (2026-11-15, commit 2794ff0), two rulings: "Fix now in 24-05 (Recommended)": "Registers one new finding (S3, card OD-54, ruling D-04) and fixes it in this plan with the usual safeguards: a failing test first, one fix commit, and its own proof. The same commit adds tests showing a reorged approval and a reorged public-route sell are already repaired. AUD-TX-012's existing proof is untouched. When 24-13 later rebuilds the deliberate buy, these tests make it keep the repair. Money: from this plan on, the bot's records match the chain after a reorg." And "Remove the row (Recommended)": "Delete the reorged sell's trade row, and keep its full contents in a log line and the alert. The trades table then only ever lists sales that really happened, so no money check, now or later, can count a sale that didn't happen. Ruling D-23 stays exactly as written. The full-sell repair already committed switches from 'mark failed' to 'remove' in the same fix. Cost: until 24-17 adds its exit_attempts table, the only record of the attempted sale is the log and the alert. This goes against the plan's 'never deleted' line, which was there to keep a record of the attempt." The second ruling overrides 24-05-PLAN.md:228's "the sell row it wrote stays and is annotated, never deleted" for reorged-out sells (D-23 unchanged).
- **BUNDLE-WAIT-REVIEW-01** (2026-11-15, commit fe4fa6e): "Keep today's timing (Recommended)": "Option C. The bot waits until the first target block, as the library did, then decides from the chain's receipt and nonce, with no listener that can crash. Timing is identical to today, and the crash is fixed at its source per D-01. The 'wait past the last target block' helper still exists for Task 6's anti-rug priority lane, the case that bound was sized for. Your ruling amends the plan line that says 'past the last target block'. Money: no change to how long any buy or exit waits; the bot just stops crashing." It amends the must-have truth "AC-19 (AUD-TX-009 part) / C10 ... waits past the last target block": the strategy waits with its own bounded poll until its FIRST target block, then decides with reconcileInclusion inside the unchanged confirm window; SPEC AC-19 is unaffected. 24-05-PLAN.md itself is not edited.

## Severity changes and new registrations

Standing instruction (2026-11-11, verbatim): "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading".

- **AUD-TX-031** (S3, capital EXPOSURE, card OD-54, ruling D-04, related AUD-TX-012, owner Phase 24, population wave A; commit 2794ff0): a reorged-out partial sell and a reorged-out deliberate buy (private and public leg) left durable state wrong, and a reorged-out sell's own trade row stayed in `trades`, where every money reader counted it as a sale. Fixed in c119d38.
- **AUD-TESTI-031** (S4, test quality, no card, owner Phase 29; commit dc4cfac): a `test/realpath/harnessRestart.test.ts` case builds its "database outside the OS temp folder" example from the repo root (harnessRestart.test.ts:129), so from a checkout inside the OS temp folder it is not outside it and the guard correctly accepts it.
- No severity changed.

## Orchestrator findings A-C (CONTINUATION 2)

- **A. Repair scope.** Approvals: covered (a sell cannot stay on chain without its lower-nonce approval, so a reorged-out approval reorgs out its sell, whose handler restores the position; every sell re-checks the allowance before signing). Public-fallback full sells: covered by cf83cbb (startInclusionRecheck with the sell's finality handler). Partial sells and the deliberate buy were real gaps; the operator ruled "Fix now in 24-05", registered as AUD-TX-031 and fixed in c119d38, which also adds the plain regression cases for the reorged approval and the reorged public-fallback sell (the latter RED under the mutation "removed at once": `expected undefined to be defined`).
- **B. Gates at 351967f, re-run in a throwaway worktree outside the OS temp folder:** realpath 194 files 407/407, verdict untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0; `FLIPS OK named=AUD-EXIT-020,AUD-TX-012 flipped=`; envExampleSpecs, envExampleSync, integration txManager and unit antiRugReason 34/34 pass; MANIFEST-OK rows 36 files 11 guards 1; census 24 sites, 10 locked, 0 problems; worktrees removed (link removed first), main node_modules sentinel intact. A first run from a worktree inside the OS temp folder failed 2 harnessRestart cases: the first is AUD-TESTI-031, the second its leftover (AUD-TESTI-029). The `[recordings] ... not a live update token` line is expected (recordingsGuard.test.ts:490 forces it).
- **C. At cf83cbb the flip gate read `FLIPS FAIL unnamed=0 failed=2`:** AUD-EXIT-023's RED drive and the recordingsGuard AC-23 order check pinned the old immediate close. The only sanctioned rewrite is the unnamed-flip redo, so the fix was the separate test commit e4ab112. AUD-EXIT-020's R2 proof runs the tests as committed at cf83cbb, so e4ab112 cannot affect it (confirmed by its PROOF PASS at cf83cbb).

## Orchestrator review of the Task 7 draft (CONTINUATION 7)

1. **The draft patch was reviewed against Task 7, the must-have truths and the threat rows before any commit.** Kept as drafted: the ticket and promotion rules (one synchronous step, timer and abort remove from whichever queue, idempotent, only a still-queued waiter moves), the sell-lock hand-off, the position-level result, the partial yield, nonceLockOptsForExit(reason, step, ticket) at every exit acquisition. Changed before committing: the step-aside nonce rule (item 2), the no-step-aside-after-the-last-attempt rule, an uncached nonce read on resume, and the four missing real-path cases. Differences kept, with reasons:
   - `requestAntiRugUpgrade(chain, token, handoff, signal?)` takes a hand-over function and the dispatch's signal beyond the plan's two arguments, because exitManager cannot import exitEngine (it would be an import cycle).
   - An anti-rug exit's own run carries no ticket, so a second anti-rug dispatch during an anti-rug exit is still refused (AUD-ANTIRUG-003 unchanged), and repeat dispatches during an upgrade join it (a repeat request returns the same promise).
   - No double failure count: when the in-flight exit already sold with anti-rug settings and the position is still held, the hand-over returns false and re-arms the poll if it is not armed, without running the failed-held handling a second time (that exit's own failed-held handling ran once under the anti-rug reason).
   - Files outside the plan's list: src/utils/mevStrategies/types.ts (leg 'sell', upgradeRequested, EscalationUpgradedError) and src/utils/txManager.ts (escalatePrivateSell reports `upgraded`); 18 unit/integration/fork mock factories gained the new exports; unit antiRugReason Test 3b reads the sixth submitPrivateSell argument.
   - The failed-held trade row's `trades.status` is not pinned in the remainder-fails case: it reads 'failed' today (src/exitEngine.ts catch path), which is AUD-API-001's claim (D-23, 24-09).
2. **Step-aside nonce rule (money path).** Checked against the code. The plan's literal rule ("resume with a re-read 'latest' nonce; if the nonce advanced, the existing nonce-advanced branch reconciles the previous hash without resubmitting") runs the branch at src/utils/mevStrategies/reconciliation.ts (top of the attempt loop): with the priority op's transaction on that nonce and none of ours, reconcileInclusion reads 'landed-not-ours' after its full 45 s window, resolveOutcome alerts "MEV nonce advanced but our hash has no receipt" and throws, and the no-double-sell guard in src/exitEngine.ts then reads the same nonce as inconclusive, alerts again and skips the public fallback; the sell is retried only by the next poll. That contradicts D-03's own text ("then the routine sell continues with a re-read nonce"), so it is not a real alternative under the ruling. The rule built (reconciliation.ts sellBoundary :718, freshNonce :766, resumeAfterStepAside :776): a sell steps aside only after its attempt was decided not landed with the head past its last target block, no receipt and the nonce not advanced (a Flashbots bundle cannot land after its last target block, and its nonce is then taken by the priority op, so the old attempt can never land); on resuming, the nonce is re-read with a raw `eth_getTransactionCount` (an ordinary read was answered from ethers' 250 ms cache with the consumed nonce in the first run of the case below, which signed the resumed attempt on the used nonce); when it advanced, the previous hash is reconciled once more without resubmitting (a receipt found is reported landed or reverted); otherwise the escalation goes on at the re-read nonce with its remaining budget. After its last attempt a routine sell does not step aside: the escalation ends at once, releasing the lock, and the decided attempt is cleared from the caller's handle, so the guard does not read the priority op's nonce as a sale of ours. This does not change what 24-12's settle helper builds on (stepAside's lock-level semantics are the plan's; 24-16's approve-at-buy step-aside reuses the same loop). Proven by two real-path cases in nonceLock.test.ts:
   - (a) step-aside then the resumed attempt lands: the priority op signs on the first attempt's nonce, the resumed attempt on the next one, exactly one sell lands (the resumed one), the first attempt is never mined, no landed-not-ours, no inconclusive guard, no fallback.
   - (a2) step-aside then the resumed attempt misses: the public fallback still sells (one public sell at the re-read nonce, mined).
   - RED under the named mutation "after a step-aside the previous attempt is kept, so the advanced nonce reads as a lost race (the plan's literal nonce-advanced branch)": (a) fails at nonceLock.test.ts:697 (`mev.reconcile.landed-not-ours` expected [], got one record); (a2) at nonceLock.test.ts:718 (`exit.fallback.failsafe.inconclusive` expected [], got one record).
   - (b) A routine sell never steps aside on a public route: sellBoundary acts only when the attempt carries `waitUntilCannotLand` (reconciliation.ts:718-720), which only the Flashbots strategy returns (src/utils/mevStrategies/flashbots.ts:281, :347, :491); passthrough and bloXroute attempts settle through the normal reconcile (mined, replaced or nonce consumed), and the public fallback (executePublicFallbackSell) runs outside the escalation loop. So no mined or replaced public sell is ever resumed.
3. **red-proof-conversions `reason` group** re-run in the foreground at 86d0ab6 (clean tree), exit 0: RED-OK reason-union-drops-antirug; RED-OK antirug-gas-dropped (x2); RED-OK gas-on-every-reason; RED-OK multiplier-not-threaded (x2); RED-OK partial-unsubscribes. `--check-manifest`: MANIFEST-OK rows 36 files 11 guards 1.

## AUD-EXIT-014 claims: RED on the pre-fix code

Run against d6f323d's src (the six fixed src files checked out, run, restored byte for byte):

- antirug-exit-refused-while-sell-lock-held: `{ antiRugExitSucceeded: false }`.
- same-token-antirug-upgrades-routine-exit: `{ sellsAfterTrigger: 1, settings: 'routine', refused: 3, dispatchOutcome: 'exit-fired-failure', breakerSlots: 3, failureAlerts: 0 }`.
- queued-routine-exit-promoted-ahead-of-buy: `{ waiterLane: null, waiterOp: null, buyPreempted: false, buyAttemptsSignedAfterTrigger: 1, tSellSignedBeforeNextBuyAttempt: false, sellsAfterTrigger: 0, settings: 'routine', dispatchOutcome: 'exit-fired-failure' }` (attempts are read from the relay calls, so an attempt whose simulation fails still counts as signed).
- partial-inflight-remainder-sold-by-antirug: `{ partialSellsSigned: 1, antiRugFullSellsAfterTrigger: 0, positionClosed: false, dispatchOutcome: 'exit-fired-failure' }`.
- partial-before-sign-yields-to-antirug: `{ partialSellsSigned: 1, antiRugFullSellsAfterTrigger: 0, positionClosed: false }`.
- Each failed on its label; the R2 proof repeated this twice.

Named-mutation REDs (each applied to the fix tree, run, restored byte for byte):

| Case | Mutation | RED |
|---|---|---|
| queued-routine-exit-promoted-ahead-of-buy | promotion only flags later acquisitions (promote() returns before moving the waiter) | label fails, `waiterLane: null` |
| partial-inflight-remainder-sold-by-antirug | the upgrade promise resolves with the in-flight exit's own result (true: the partial landed) | label fails |
| partial-before-sign-yields-to-antirug | the same, with the yielded partial's own result (false) | label fails |
| a failed upgraded sell is reported once | the upgraded dispatch also records the routine exit's failure | `expected 4 to be 3` (alerts) |
| a failed remainder sell leaves the position failed-held | the upgrade path skips the failed-held handling of the remainder | `expected [] to have a length of 1` |
| (p1) | the wait timer splices only the routine queue | `expected 'pending' to be 'fulfilled'` |
| (p2) | the abort listener splices only the routine queue | `expected 'pending' to be 'fulfilled'` |
| (p3) both runs | a repeat promote() moves the waiter to the tail again | `expected [ …(2) ] to have a length of 1` |
| (p4) grant-first | promote() inserts the waiter without checking it is still queued | `expected 1 to be +0` |
| (p5) | promote() puts the waiter at the head of the priority queue | order mismatch |

## D-57 lending cases (i)-(xi): named-mutation REDs (5f5fedf)

| Case | Mutation | RED |
|---|---|---|
| (i) | takeoverGrant returns null | `expected null to deeply equal { …(3) }` |
| (ii) | an unsettled grant releases to the priority queue | `expected null to deeply equal { status: 'unused' }` |
| (iii) | the lender is re-queued at the tail of the routine queue | order mismatch |
| (iv) | the lender gets a wait timer | `expected 'pending' to be 'fulfilled'` |
| (v) | priorityWaiterOps lists the routine queue's ops | `expected [ 'exit.sell' ] to deeply equal []` |
| (vi) | lendToPriority marks the holder lent before it checks for an eligible waiter | `expected false to be true` |
| (vii) | the lender is not marked active again when it resumes | read mismatch |
| (viii) | a throwing taker's turn ends through the plain release | `expected undefined to deeply equal { status: 'unused' }` |
| (ix) | abort-after-grant takes commit A's release-to-next-waiter path | `expected null to be 3` |
| (x) | the predicate is ignored | `expected 'fulfilled' to be 'pending'` |
| (xi) | lendToPriority matches eligible against the op a waiter queued with | the lend throws "no eligible priority waiter" |

## For 24-12 (the lending primitive's contract)

- Call `currentNonceLockScope(wallet)` inside the holder's own locked body. `whenYieldRequested(eligible)` resolves as soon as a queued priority waiter's op passes `eligible` (at once if one already does; a ticket promotion counts from the promotion); it never rejects, and its listener is dropped when the holder releases. `priorityWaiterOps()` lists the queued priority ops in order.
- `lendToPriority({ nonce, payload }, eligible)` is synchronous up to its returned promise: it throws a programming error (and changes nothing) unless the caller is the active holder and an eligible priority waiter is queued; otherwise the first eligible waiter (ineligible ones keep their places, a promoted waiter is eligible under its renamed op) is granted the lock with a `NonceTakeoverGrant { wallet, nonce, payload, settle }`. `isActive()` reads false until the lender holds the lock again.
- The taker's body reads `currentNonceLockScope(wallet).takeoverGrant()` (24-12 Task 10 makes that every exit acquisition body's first statement) and calls `settle({ status: 'taken', hash })` once it signed on the nonce, or `settle({ status: 'lost-race' })` when the nonce was consumed; the first settle wins.
- Guarantees: while the grant is unsettled no routine or ineligible waiter runs; every end of the taker's turn (return, throw, abort after the grant before its body) goes through finishTakerTurn; an unsettled grant passes to the next eligible priority waiter, else the lock goes straight back to the lender with `{ status: 'unused' }`; a settled grant releases as usual (priority first) with the lender waiting at the head of the routine queue, resolving with the taker's result. The lender has no wait timer and its caller's signal does not cancel it.
- exitManager: `antiRugUpgradeRequested(chain, token)` and `whenAntiRugUpgradeRequested(chain, token)` (resolves when the flag is set, at once if it is; never rejects). `currentNonceLockScope(w).yieldRequested()` is live (since de573c4); `stepAside()` is real (86d0ab6).

## Priority-lane callers and the exit acquisition sites

Only anti-rug exits take the priority lane, chosen in one place, `nonceLockOptsForExit(reason, step, ticket)` (src/exitEngine.ts:464), plus a routine exit run whose ticket an anti-rug exit of the same token promoted. Sites: the V3 and V2 approval wraps around ensureApproval in fullSellLocked (anti-rug: `antirug.approve`), the private sell in submitPrivateSell (`antirug.sell`), the public fallback's approval and swap (`antirug.approve`, `antirug.sell`); the partial-sell approval and tier sell are routine (`exit.approve`, `exit.sell`) unless promoted. Buys are routine (`buy.snipe`, `buy.deliberate.private`, `buy.deliberate.public`). Callers that wrap a lock-taking call in a timeout or watchdog pass an AbortSignal: src/anti-rug/exitTrigger.ts (withTimeout gained an abort option) and src/utils/exitWatchdog.ts; bloxroute.ts uses withTimeout only around a relay call and never takes the lock.

Detached continuations inside locked bodies (Task 1, Pitfall 3), listed before e01932b by reading every locked body and its callees: none starts a timer, interval, un-awaited call or event handler that can reach withNonceLock for the same wallet; the only detached handler was the Flashbots library's bundle.wait() 'block' listener (provider reads only; removed by AUD-TX-009's fix). The census kept 10 locked sites throughout (24 sites, 0 problems at every check).

## Design choices recorded (file:line at HEAD)

- AUD-TX-012 / AUD-EXIT-020: per-chain block times in the chain templates (src/chainRegistry.ts:243 ETH 12 s, :308 BSC 3 s, :366 Base 2 s, :424 Arbitrum 250 ms); a relanded transaction is followed for at most `MAX_RECHECK_ROUNDS = 3` rounds (reconciliation.ts:114); the reorg alert comes from the caller's repair handler when there is one; the close is deferred so only the exit_state delete waits for the depth (exitEngine.ts:1554 `exit.full.close-pending`), so the serial exit worker and the 60 s anti-rug watchdog are not held.
- AUD-TX-031: a sell can no longer land once the head is at or past its last target block, while the buy repair keeps AUD-TX-012's rule (past it, one block more conservative); the swap-deadline bound is the send time plus 60 s (600 s for the public fallback); a sell reorged out with the balance already gone keeps its row; a deliberate buy of an already-held token is compared against the balance before the buy (still limited by AUD-EXIT-018's per-token timers); the sell row is logged with every column, named in one alert and deleted by exact id through `deleteTradeById`, which deletes only sell or partial_sell rows; AUD-TX-012's detail `toBe('failed')` became `toBeUndefined()`.
- AUD-TX-009: the strategy's own success signal keeps the library's meaning (a receipt of either status); the shared loop still judges a status-0 receipt as reverted (AUD-TX-020); no recording changed; four unit/integration mocks had a block height that never moved, so each now moves to the target block after the first read; inclusionReconciliation.test.ts expects flashbots.bundle.included instead of mev.reconcile.included; new unit test waitPastTargetBlock.test.ts.
- AUD-TX-003: assertNonceLockBounds() (called by startMultiChainBot) refuses boot on a malformed NONCE_LOCK value; the deliberate private leg is also preempted (escalatePrivateBuy rethrows, so it never falls through to a public buy); public buys never yield (Pitfall 12); on a stalled chain the buy does not yield (logged `mev.escalation.yield-deferred`).
- **Stalled chain, with numbers (orchestrator addition).** If no block arrives during a buy attempt, the head never passes the attempt's last target block, so the attempt can still land when blocks resume: under D-02 the buy keeps the lock (yield-deferred after the 45 s bound and again at the next boundary). The anti-rug exit waiting in the priority lane is bounded first by its own 60 s watchdog (WATCHDOG_BUDGET_MS), well inside NONCE_LOCK_PRIORITY_WAIT_MS (150000): at 60 s its waiter is removed (NONCE_LOCK_ABORTED, it never signs late), the dispatch is reported failed with one breaker slot and one watchdog-abort alert, and the position stays held and monitored. On a stalled chain no sell could be included anyway, so the wait costs no sale. Once blocks resume, the buy either lands in its targets or yields at its next boundary; until AUD-ANTIRUG-004's retry (24-19, D-40) lands, a dropped anti-rug dispatch is not retried automatically and the alert is what tells the operator. This matches D-02's "can no longer land".

## AUD-TX-028 limit (held reads in this plan's tests)

No test of this plan holds a read on a chain's HTTP provider while it decides a result: lock holders are test ops whose bodies await a promise the test controls; in-flight exits are held at their Flashbots simulation (eth_callBundle on the relay); the AUD-TX-008 claims hold one call on purpose and assert only that call's bound. The tests relied on no AUD-BUY-016 or AUD-ANTIRUG-025 limit (every buy is ETH V2; no test restarts the graph with an open position).

## Deviations from Plan

1. **[Rule 1] Step-aside nonce rule** (86d0ab6): the plan's literal rule replaced by "continue at the re-read nonce after one more reconcile of the previous hash", plus no step-aside after the last attempt and an uncached nonce read on resume. Reason, proof and mutation REDs above.
2. **[Rule 2] Four AUD-EXIT-014 real-path cases written in this continuation** (the draft had three of seven); the shared `driveChain` fixture gained an optional `landIf` (default unchanged for every other file); the partial cases run with `MEV_BUY_TARGET_BLOCKS=6` because the rug mines two blocks while the tier sell's simulation is held (with 3 targets its first attempt missed and the dispatch's 60 s watchdog fired first: diagnosed, not a fix defect).
3. **[Rule 3] Section 3 step 6 redo used twice** (unpushed HEAD only): 7b8262d (AUD-TX-008 after the AUD-TX-006 window commit 23fb2eb) and 351967f (AUD-TX-012 naming AUD-EXIT-020 after `FLIPS FAIL ... flipped=AUD-EXIT-020` at 5a61612). For AUD-TX-008 the window commit had to come before the fix so the fix commit itself passes the flip gate and its proof (D-56).
4. **[Rule 1] Follow-up test commits after a fix commit whose flip gate failed on a pinned old shape:** e4ab112 (AUD-EXIT-020, finding C), d1ac33d (recordingsGuard AC-23 order after AUD-TX-020's extra receipt read) and a004e3a (AUD-TX-012's reorged-buy case now settles the second buy's anti-rug arming; it had produced 2 unhandled rejections). The only allowed rewrite is the unnamed-flip redo, so each is its own commit; none touches a proof (each proof runs its tests as committed at its own fix commit).
5. **[Rule 1] a501ef2** corrected AUD-TX-031's money-readers claim setup (the first setup reorged the partial sell out after its own depth re-check had finished, which no repair covers by design); RED re-verified on the pre-fix code.
6. **AUD-TX-003 register gate:** between 32973b0 and de573c4 the register check failed on one stale test/.env.test ledger row; fixed by d6f323d after the last fix commit so the two fix commits stay consecutive. A register gate was red at both AUD-TX-003 fix commits for that reason only; it does not affect the proof, which judges commits, tests and wrappers, not the register.
7. **AUD-TX-003 after-marker pins** do not pin trades.status (AUD-API-001's claim). The three AUD-TX-002 window tests set NONCE_LOCK_WAIT_MS=3600000 (prose citation, no trailer).
8. **AUD-TX-012 / AUD-EXIT-020:** 15 golden masters re-recorded changed only `at` and `urgency_start_ts` (+10 ms each, the extra receipt read); flashbots-v2-anti-rug's header lost AUD-EXIT-014 from its SUSPECT tag (trace unchanged).
9. **Partial-sell count measured by nonce:** a re-signed attempt of the same tier sell (new deadline, same nonce) is the same sell.

**Total deviations:** 9 (Rule 1: 5, Rule 2: 1, Rule 3: 1, recorded facts: 2). **Impact:** each keeps a ruling's text or a proof valid; no scope added beyond the operator's rulings.

## Issues Encountered

- The wave-0 gate run was moved to the background after 180 s; I waited for its output file to complete without starting other work, and it completed with GATE_FAIL=0.
- Warning and error lines my tests produce are each forced on purpose: missed bundles (`mev.reconcile.not-landed`), budget exhausted after forced misses, the forced remainder revert (`exit.full.failed`, `exit.failed.held`), the forced timeouts and aborts of the lock cases, `buy.preempted-by-antirug`, the circuit-breaker trip of the failed-upgrade case. 0 unhandled errors in every run.
- Each full railed run leaves one `csb-db-probe-*` folder in the OS temp folder (AUD-DB-025, fixed in 24-06); not registered again.

## Gates run (Node 22.16.0)

- **Wave-0 gate at 5f5fedf** (`gate/wave-gate.sh 0`): tsc ×3 clean; full railed suite under verify-prod-untouched --manifest: **245 files, 1819 passed, 0 failed, 0 skipped** (unit 1102, integration 264, realpath 453), wall 252 s, verdict untouched, manifest equal, ledger ok (run vpu-20261116T022144-16412-690387): **nonLoopbackAllowed 0, telegramAllowed 0**, 0 unhandled errors; check-recordings-compared ok; check-realpath-mocks and check-vi-mock-paths 0 violations; census 24 sites (10 locked, 13 unlocked, 1 dead), floor 24, 0 problems; MANIFEST-OK rows 36 files 11 guards 1; check:commits PASS; `check.ts --stage triage` PASS; `--stage phase24 --through-wave 0` PASS (pending 110); src/scripts/dashboard clean; GATE_FAIL=0. e1ccd9e (after the gate) changes test comments only.
- **At HEAD e1ccd9e:** check.ts partial, consolidation and triage PASS; phase24 --through-wave 0 PASS (pending 110); check:commits PASS; tsconfig.fork24.json clean.
- **Flip gate after each fix commit:** OK at every finding's own fix commit (named as recorded per finding); at 86d0ab6 `FLIPS OK named=AUD-EXIT-014 flipped=` (realpath child exit 0, nonLoopbackAllowed 0, telegramAllowed 0); at 5f5fedf `FLIPS OK named= flipped=`.
- **AC-10 repeatability:** the 47 non-fork test files changed in this plan ran three times with the JSON reporter: 335 tests each run, all passed, 24 fixedBug and 10 knownBug test records, identical digest d607fb4a702eab0b all three times.
- **Timing:** every test with its own limit is below a third of it in the full run (slowest: step-aside-then-miss 10.5 s of 30 s; AUD-TX-003 lane claim 3.2 s of 30 s); the measured times are now in the tests' comments (e1ccd9e). The lending and promotion cases take under 0.4 s each against the 15 s default.
- `git status --porcelain src scripts dashboard` empty; no csb-proof worktree registered.

## Hand-offs

- **For 24-08 (wave A gate):** re-run every proof above from a clean checkout; AUD-EXIT-020 and AUD-TX-031 are wave A entries; re-run the eleven lending mutations (5f5fedf has no Fixes: trailer).
- **For 24-09:** no reorged sell row is ever left `failed` (it is removed), so its landed-failed migration cannot meet one, and its rebuilt SELL_SIDE_ACTIONS readers need no status filter for reorgs. The failed-held buy row still reads 'failed' (AUD-API-001, D-23).
- **For 24-10:** release the D-13 claim and reservation on `NONCE_LOCK_PREEMPTED` (the buy handlers alert `buy.preempted-by-antirug` and return today).
- **For 24-12:** the lending contract above; `yieldRequested()` is live and `stepAside()` is real.
- **For 24-13:** the deliberate-buy reorg repair (both legs) and its AUD-TX-031 tests exist and must survive the rebuild; the deliberate private leg's preemption path exists.
- **For 24-16:** approve-at-buy's settle can reuse the routine step-aside (the boundary acts only on attempts with a `waitUntilCannotLand`, so give its private settle one).
- **For 24-17:** until exit_attempts lands, a reorged-out sell's only record is its log line (every column) and its alert; exit_attempts should carry the reorged-out outcome of an attempt. 24-17 Task 11 skips AUD-EXIT-020.
- **For Phase 29:** AUD-TX-006's in-lock stats call is now bounded at RPC_TIMEOUT_MS per attempt; its endpoint-still-answers claim stays open. AUD-TESTI-031 is owned there.

## STATE.md lines this plan changes

None of the existing Blockers/Concerns or Operating Notes lines states a fact this plan's work changes (the deliberate-buy rule waits for AUD-BUY-001 and AUD-ANTIRUG-025), so all are kept. Decisions and metrics are added through the state tools.

## User Setup Required

None. New env keys (NONCE_LOCK_WAIT_MS, NONCE_LOCK_PRIORITY_WAIT_MS, <PREFIX>_CONFIRM_DEPTH; RPC_TIMEOUT_MS now wired) have defaults and descriptions in .env.example; R10 (24-21) checks the operator's real .env.

## Next Phase Readiness

Ready for 24-06. Wave A continues with 24-06 and 24-07; 24-08 gates it.

## Self-Check: PASSED
