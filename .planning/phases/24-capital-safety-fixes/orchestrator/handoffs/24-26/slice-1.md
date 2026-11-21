# 24-26 slice 1 hand-off (Tasks 1-2): Task 1 done, STOPPED before Task 2 on a new S1

## STOP: a new S1 sibling of AUD-TX-036 (bloXroute), not yet registered

24-REVIEW.md CR-14 names it: "The bloXroute taker has the same flaw for a lender that mines after
decideTakeover's window". AUD-TX-036 was registered for Flashbots only, and Task 1 fixes Flashbots only.
At HEAD, `src/utils/mevStrategies/bloxroute.ts` `decideTakeover` polls its own and the lender's receipts for
one MEV_CONFIRM_WINDOW_MS (45 s), then returns 'open' with the grant unsettled. The helper's reconcile window
that follows (`reconciliation.ts`, the `landed-not-ours` throw in submitWithReconciliation) does not know the
lender's hashes. So a lender mined in that second window is read as landed-not-ours. The guard then skips the
public fallback, and the BSC anti-rug sell is not made until the next dispatch.
- My grade: S1 STRAND, the same grade AUD-TX-036 got for the same effect. The card says to STOP on a new
  S0/S1, so it is not fixed.
- Not registered: a new finding falls into the triage population (`check.ts --stage triage` FAILs with no
  triage record), and `confirmed` needs a RED test. Registering it therefore means writing a BSC bloXroute
  RED first, as AUD-TX-032 was registered (b4b816d8). The draft finding (AUD-TX-050, all fields) is below.
- The fix shape: decide a bloXroute takeover from chain truth until a receipt (ours or the lender's) or a
  foreign nonce consumer appears. Or give the helper the lender's hashes, so that a nonce advance explained by
  one of them is a lost race re-signed on the next nonce (one extra attempt, outside the attempt budget).
- RED setup to reuse: AUD-TX-002.test.ts `antirug-bloxroute-takes-settling-fallback-legacy` (heldT('bsc'),
  heldU, routineFallbackOfU, driveWallet). Keep the relay transaction out of blocks past the confirm window,
  then mine U's fallback (the lender).
- Options:
  (a) The next 24-26 executor writes the RED, registers AUD-TX-050 and fixes it in this plan under D-120
      (recommended: the same code and fixtures as Task 1, and the anti-rug sell is the money path).
  (b) Register it now and fix it in a later plan. Until then a BSC anti-rug exit lent a settling nonce can
      sell late.

Draft finding (moved out of the register; write it as `.planning/audit/findings/AUD-TX-050.json` with the RED):
- title: The bloXroute anti-rug taker reads a lender that mines after its confirm window as landed-not-ours,
  so the anti-rug sell is not made
- kind finding, area src, slice TX, severity S1, capital_impact STRAND, classes [C07], files
  [src/utils/mevStrategies/bloxroute.ts, src/utils/mevStrategies/reconciliation.ts], related [AUD-TX-036],
  od_ref OD-54, escalation_ref null (an ESC ref must list the ID, AC-39), tags [phase-24, code-review-24, capital]
- evidence: bloxroute.ts decideTakeover (one confirm window, then 'open'); reconciliation.ts
  submitWithReconciliation's landed-not-ours throw (the helper window that follows)
- found_date 2026-11-21, found_phase/owner_phase 24, audited_sha = the registering HEAD

## Commits (a89bb975..)

- fe2b2940 test(24-26): AUD-TX-036 RED
- 07a582a2 test(24-26): AUD-TX-038 RED
- ab33d93f behavior(24-26): lost-race re-signs read the nonce with the exported uncached freshNonce (Fixes: AUD-TX-038)
- d3bb8e19 docs(24-26): AUD-TX-038 triage fixed
- 335b76a9 behavior(24-26): the Flashbots taker races its own and the lender's receipts until its bundle can no longer land (Fixes: AUD-TX-036)
- 730d3b11 docs(24-26): AUD-TX-036 triage fixed
- e0fd0fa2 test(24-26): AUD-TX-048 RED
- 0dad3a71 behavior(24-26): takeover payload hashes read live, the takers' recorded hashes included (Fixes: AUD-TX-048)
- e6e66238 docs(24-26): AUD-TX-048 triage fixed

## Findings fixed

AUD-TX-036 (CR-14), AUD-TX-038 (CR-16), AUD-TX-048 (IN-24). Triage RESULT PASS after each.
`grep -c "export async function freshNonce" src/utils/mevStrategies/reconciliation.ts` = 1.

## New and converted test files

- New: test/realpath/triage/AUD-TX-036.test.ts, AUD-TX-038.test.ts, AUD-TX-048.test.ts (each converted to
  fixedBug with `// closes-finding:` in its fix commit).
- New fixture: test/realpath/triage/fixtures/AUD-TX-036-takeover.ts. It holds the takeover worlds of
  AUD-TX-002.test.ts, copied and exported (the Base passthrough world and the ETH Flashbots world).

## Tests run

- Own triage files: 036, 038 and 048 each green after its fix (1/1, 0 unhandled).
- Pinned tests after the CR-14 fix: AUD-TX-002, AUD-TX-032, txSettle, nonceLock, strategyOnSigned: 5 files,
  82/82. After the IN-24 fix: AUD-TX-002, AUD-TX-032, txSettle and the three new files: 6 files, 50/50.
- Unit+integration at the slice end: 166 files, 1521/1521, 0 failed, 0 unhandled.
- test/realpath/scenarios run alone, last: 4 files, 22/22 passed. No recording differed, so nothing was
  re-recorded.
- check-realpath-mocks: 0 violations (283 files).

## What the next executor needs (Task 2 and the STOP item)

- Task 2 (AUD-TX-037 CR-15, AUD-TX-044 IN-20) has not started; no test exists for either.
- CR-15 surface at HEAD:
  - withNonceLock: bot.ts 3 calls (442, 1588, 1896), exitEngine.ts 11, privateApproval.ts 1.
  - currentNonceLockScope: txSettle.ts 166 and 269, reconciliation.ts 1110 and 1163, privateApproval.ts 117.
  - Also exitEngine `currentTakeover`, emergencyJob.ts `nonceLockHolderOp(p.wallet)`, and the stuck marks
    (`markWalletStuck`/`clearWalletStuck`, txSettle.ts).
  - All of these need the chain once the key is `<chain>:<wallet>`.
  - About 170 test call sites: nonceLock.test.ts alone has 85. The unit mocks of withNonceLock
    (exitInclusionLadder, exitWorker, antiRugReason, failedExitBalanceTruth, exitEngineSell, ...) take
    `(addr, op)` and would run the wrong argument.
  - The census reads `n.arguments[0]` (scripts/check-signing-census.ts:610) and has about 30 self-test
    snippets.
- A CR-15 RED that works on this harness: a real lender (an ETH deliberate public buy settling, or
  txSettle.test.ts's sendAndSettle) and a chain-B anti-rug op queued on the graph's withNonceLock as
  `{ lane: 'priority', op: 'antirug.sell' }`. Correct: no `nonce.lock.lent` to it, and its body sees no
  takeover grant. Today: it is lent the ETH nonce, and its payload.chain is 'eth'.
- An IN-20 RED: a priority op with an unfinished ticket (createNonceLockTicket) whose body sets
  WATCHDOG_BUDGET_MS to a malformed value. Its release then throws in holdForRun with the holder still set,
  and a second op for the wallet never starts. Restore the env in finally.
- Harness facts learned:
  - FakeNode never mines a public transaction that a same-nonce public replacement replaced. That is why the
    passthrough lost-race site cannot be driven, and why the Flashbots world (bundles do not replace) is used.
  - driveBlocks/driveEth mine every non-held public transaction of the wallet in the same step that sends it.
    Add a hash to `held` before its broadcast.
  - driveBlocks checks `until` only once per block, so parked-read timing inside ethers' 250 ms cache needs
    stepUntilTrue with 10 ms steps.

## Decisions and deviations

- D-388: AUD-TX-038's RED drives the Flashbots re-sign site. The passthrough site cannot be driven on the
  FakeNode (see the harness facts above). The fix covers all three sites.
- D-389: The CR-14 race also polls the taker's own receipt. A bundle mined in a later target block settles
  the grant 'taken' at once (logged tx.takeover.landed-late) and is reported nativeConfirmed. The helper
  still checks its receipt status.
- D-390: The takeover worlds were copied into a fixture rather than moved out of AUD-TX-002.test.ts, so that
  pinned test stays untouched.
- D-391: AUD-TX-048's first taker is a test op on the graph's own lock, standing in for a taker whose send
  errored after its transaction went out. Its transaction is sent publicly and kept out of blocks until the
  test mines it.
- D-392: AUD-TX-048 is graded S3 / capital none, but its RED shows an anti-rug sell not made (STRAND). It is
  not regraded here, and nothing else in the register was touched.
- D-393: Stopped after Task 1 for the new S1 above (card STOP rule). Task 2 is left to the next executor.
