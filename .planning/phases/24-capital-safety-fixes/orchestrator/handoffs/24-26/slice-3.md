# 24-26 slice 3 hand-off (AUD-TX-050, the mutant manifest row): both done, STOPPED on a new S1 sibling

Both items of the slice notes are done: AUD-TX-050 is registered and fixed, and the mutant manifest passes
again. The fix work found a new S1 with the same effect (below). It is not registered and not fixed.

## STOP: a new S1, later reconcile windows read a late lender as landed-not-ours (draft AUD-TX-051)

AUD-TX-050's fix covers the helper's reconcile window after the bloXroute taker's own window. Two more
windows after a takeover attempt that ended unsettled still do not know the lender's hashes:

1. The exit's no-double-sell guard (src/exitEngine.ts executeFullSell, the `reconcileInclusion(priv.lastSignedHash,
   priv.lastNonce, ...)` call before the public fallback). It reconciles the taker's hash for one more confirm
   window. A lender that mines there is read as landed-not-ours: `exit.fallback.failsafe.inconclusive`, the
   public fallback is skipped, and the anti-rug sell is not made until the next dispatch. This applies to both
   relays.
   - Proven on BSC after this slice's fix, with an uncommitted probe (deleted). It used AUD-TX-050's world,
     with the lender mined after T's `exit.private.not-landed` instead of after `tx.takeover.not-landed`.
   - Result: fallbackSkipped 1, lost race 0, no sell on the next nonce, landedNotOurs 0 (the guard does not
     log that op).
2. The Flashbots taker's `ended` branch (src/utils/mevStrategies/flashbots.ts submit, after `raceUntilCannotLand`).
   It returns the attempt without the lender's hashes, so the helper's window after the bundle's last target
   block is blind to the lender. A lender that mines there is landed-not-ours, which is AUD-TX-050's mechanism.
   This is a code reading, with no test.

- My grade: S1 STRAND, the grade AUD-TX-036 and AUD-TX-050 got for the same effect. The card says to STOP on
  a new S0/S1, so it is not fixed.
- Not registered, as slice 1 did: an S1 needs an escalation holding the operator's answer, and `confirmed`
  needs a RED test. The draft is below.
- Options:
  (a) Fix in 24-26 (recommended): a RED for each site first, then two changes:
      - flashbots.ts `ended` returns `{ ...result, lenderHashes: tk.priorHashes }`, the one-line mechanism of
        3acc1f02.
      - The guard passes the takeover's prior hashes to its `reconcileInclusion` (`lenderHashes`). The exit
        already has them: `takeoverFirst.priorHashes`, which pRec.contest records. The guard reads a
        `lost-race` as "our sell did not land", which leads to the balanceOf guard and then the public fallback.
        `sendAsTakeover` sees the nonce consumed, settles the grant lost-race and signs on the next nonce.
      - Money: the anti-rug sell goes out in the same dispatch, through the public fallback on the next nonce.
  (b) Register it now and fix it in a later plan. Until then, when the lender mines late (more than about 90 s
      after the taker signed on BSC), a BSC or ETH anti-rug exit that was lent a settling nonce sells late, at
      the next dispatch.

Draft finding (write it as `.planning/audit/findings/AUD-TX-051.json` with the RED):
- title: After a takeover attempt ends unsettled, the exit guard's reconcile (both relays) and the Flashbots
  helper window after the bundle's last target block read a lender that mines there as landed-not-ours, so
  the anti-rug sell is not made
- kind finding, area src, slice TX, severity S1, capital_impact STRAND, classes [C07], files
  [src/exitEngine.ts, src/utils/mevStrategies/flashbots.ts], related [AUD-TX-036, AUD-TX-050], od_ref OD-54,
  escalation_ref: the ESC that records the operator's answer (it must list the ID, AC-39), tags [phase-24,
  capital]
- evidence:
  - exitEngine.ts: the no-double-sell guard's `reconcileInclusion` call (no lender hashes) and its
    `landed-not-ours` branch (`exit.fallback.failsafe.inconclusive`).
  - flashbots.ts: submit's `ended` branch (`tx.takeover.not-landed`, `return result`).
- found_date 2026-11-21, found_phase/owner_phase 24, audited_sha = the registering HEAD

## Commits (9ba25975..)

- b902dcfc test(24-26): AUD-TX-050 RED (registered: finding, OD-54 `findings`, phase24 `additions` row wave D,
  ESC-TX-04; triage `confirmed`)
- 3acc1f02 behavior(24-26): the bloXroute taker hands the lender's hashes to the shared reconcile; a late lender
  is a lost race, and the sell is re-signed on the next nonce (Fixes: AUD-TX-050; the claim converted to fixedBug)
- 786982d4 docs(24-26): AUD-TX-050 triage fixed (fix 3acc1f02)
- abf3dc0f test(24-26): move the buy-submit-outside-lock mutant row onto submitBuyTx's chain-first withNonceLock call

## Findings fixed

AUD-TX-050 (S1, the bloXroute half of CR-14). Triage RESULT PASS after its fixed record.
`scripts/red-proof-conversions.ts --check-manifest`: MANIFEST-OK, rows 36, files 11, guards 1, exit 0.

## What the next slice needs

- New API in src/utils/mevStrategies/reconciliation.ts:
  - `SubmitResult.lenderHashes?: readonly string[]`. These are the settling transaction's hashes, on a takeover
    attempt the strategy returns with the grant still unsettled. Only bloxroute.ts sets it.
  - `reconcileInclusion(..., opts.lenderHashes)`. When the nonce advanced and a lender hash has a receipt, it
    returns the new outcome `'lost-race'` (`hash` = the lender's hash). It does so in the window and once more
    after it. A call without `lenderHashes` behaves as before.
  - `submitWithReconciliation` handles `lost-race` in two places:
    - In-attempt: logs `mev.reconcile.lost-race`, then re-signs once outside the attempt budget. The strategy's
      next submit sees `a.nonce > tk.nonce`, settles the grant lost-race and bids normally. A second lost race
      throws (`mev.reconcile.lost-race-repeated`).
    - At the next attempt's nonce-advanced check: clears the previous attempt and signs this one on the
      re-read nonce.
- Fixture: test/realpath/triage/fixtures/AUD-TX-036-takeover.ts now also exports the BSC bloXroute world
  (driveWallet, heldT, heldU, routineFallbackOfU, dispatchExit), copied from AUD-TX-002.test.ts. That file keeps
  its own copies. A RED for the guard site (option a) reuses AUD-TX-050.test.ts:
  - Mine the lender after the second `exit.private.not-landed` (the first is U's routine exit).
  - Drive for a fixed time (150 s) rather than until the dispatch settles. U's exit settles as soon as the lender
    mines, which ends an `until` drive early.
- Harness fact: on BSC, a takeover that is not in a block within its 45 s window always outlasts the anti-rug
  watchdog (WATCHDOG_BUDGET_MS, 60 s). The dispatch then returns false (`antirug.exit.bounded-abort`) while the
  exit goes on under the lock and its sell lands. So a claim on `d.result()` is unreachable for a late lender.

## Decisions and deviations

- D-405: AUD-TX-050's fix hands the lender's hashes to the helper's existing reconcile window. The taker does
  not watch until the nonce is used, with no time bound.
  - For a relayed transaction, "can no longer land" means only that its nonce is used. An unbounded watch would
    therefore drop the public fallback when neither transaction mines, which changes when the bot sells.
  - The timing is unchanged: the taker's window, then the helper's window, then the guard.
- D-406: In the fix commit, the claim field `exitSucceeded` (`d.result() === true`) became `fallbackSkipped`
  (the count of `exit.fallback.failsafe.inconclusive`, correct 0).
  - Reason: with the lender mined after the 45 s window, the 60 s watchdog ends the dispatch before the
    re-signed sell's block (the harness fact above).
  - Observed after the fix: `mev.reconcile.lost-race` > `tx.takeover.lost-race` > re-sign relayed >
    `antirug.exit.bounded-abort` > `mev.reconcile.included` > `exit.full.private-landed`.
  - The RED's knownBug matched `{ lostRace: false, soldOnNextNonce: false, exitSucceeded: false, landedNotOurs: 1 }`.
    The new field was not run on the old code (D-120: no revert proofs).
- D-407: The bloXroute world was copied into the 036 fixture, not moved, so AUD-TX-002.test.ts stays untouched
  (as D-390).
- D-408: ESC-TX-04 (ESC-TX-02's shape) records the operator's answer:
  - operator_response quotes the question, the option label and its description word for word from the slice
    notes.
  - ruling `fix-in-plan-24-26`, citing D-404. It names no phase above 24.
  - The finding's escalation_ref is ESC-TX-04 (slice 1's draft said null; the slice notes require ESC-TX-04).
  - phase24 `additions` row: `{AUD-TX-050, D-58, OD-54, D, S1}`.
- D-409: A lost race re-signs once, outside the attempt budget. A grant settles once, so a second lost race is
  impossible and throws loudly if seen.
- D-410: The mutant row uses two single-line finds:
  - the call head → `return (async () => {`
  - `}, { op: 'buy.snipe' });` → `})();`
  - Effect: the buy's body and its send run at once while the test's holder has the lock.
  - Not run (D-120: no mutation runs). The send is reached within the test's one event-loop turn, because the
    test ctx's `getBlockNumber` is async (a microtask), as are the db mocks.
- Seen, not registered:
  - test/integration/midRunWalletCheck.test.ts logs 9 caught `antirug.dry-run.outcomes-run-failed` errors. Its
    `src/utils/db` mock has no `selectPendingDryRunEvents`.
  - This is a test-mock gap since 24-19 (284d784a), not bot behavior. The tests pass with 0 unhandled.

## New and converted test files

- New: test/realpath/triage/AUD-TX-050.test.ts. It was committed as knownBug and converted to fixedBug, with
  `// closes-finding: AUD-TX-050`, in 3acc1f02.
- Changed: test/realpath/triage/fixtures/AUD-TX-036-takeover.ts (the bloXroute world added).
- Changed: scripts/red-proof-conversions.ts (the row buy-submit-outside-lock).

## Tests run

- check-realpath-mocks before the RED: 0 violations (286 files).
- RED: AUD-TX-050 1/1 (knownBug observed). After the fix: 1/1.
- tsc --noEmit (tsconfig.json): exit 0.
- The tests that pin the takeover:
  - Files: AUD-TX-002 (which holds AUD-EXIT-009 and AUD-BUY-025), AUD-TX-032, -036, -037, -038, -048, -050,
    and txSettle.
  - Result: 8 files, 52/52, 0 failed, 0 unhandled.
- Unit+integration once: 166 files, 1521/1521, 0 failed, 0 unhandled.
- test/realpath/scenarios run alone and last: 4 files, 22/22. No recording differed, so nothing was
  re-recorded.
