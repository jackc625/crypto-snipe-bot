# 24-12 running hand-off (executor 2 = continuation 1). READ handoff.md (executor 1) FIRST, then this.

Plan base 4634e75fd08a6731db882b47b4f14f4e28b91e73 (ledger .git/gsd-plan-head-before-24-12).
Executor 2 ran 2026-11-18 about 01:00-02:40 UTC. Last commit: 2c733da. Tree clean except the never-staged
files (.planning/config.json, .planning/state.json, orchestrator/notes/*). STOPPED at a clean boundary: Tasks 1-9
done; Task 10 (the large settle + D-57/D-58 takeover task) not started (nothing of it written or committed).
Why stopped here: Task 10's two AUD-TX-002 commits must be adjacent (AC-14) and it needs deep reads of
nonceAuthority.ts (701 lines), exitEngine.ts (2885), exitTrigger.ts, db.ts intents, bot.ts handlers and the kill
point tests; doing it on a context already well used risked a truncation mid-task. A fresh agent should do 10-12.

## Fixed so far (9 findings; count from Fixes: trailers in 4634e75..HEAD)
AUD-TX-007 a57e082 (proof 5e0ad34), AUD-TX-027 c48b7aa (6efa64c), AUD-TX-021 09b8f9f (df614e2), AUD-TX-010 52241b8
(a893add), AUD-TX-019 5eb04cf (c762571)  [executor 1, see handoff.md]
AUD-TX-016 9ba6384 (proof 8796a9f), AUD-TX-018 d142214 (a831f95), AUD-TX-030 018740a (20e1a1d), AUD-BUY-018 b85880f
(2c733da)  [executor 2]. Every proof: PROOF VALID at its fix commit, RED twice on its label, GREEN twice.
No flip gate run yet under D-68 (it runs ONCE at the end: check-knownbug-flips.ts --head --since 4634e75).

## Executor 2 commits
8e9f2b7 docs: D-68 recorded verbatim in 24-CONTEXT.md (after D-66, with D-67 as executor 1's decision) and
  24-FIX-PROTOCOL.md amended (s3 step 6 + s9 rows: flip gate once per plan, --since <plan base>, late-flip search
  over the plan's fix commits; s5: the D-68 decide-or-stop list; s10 new step 3a: AC-10 once per wave gate).
7cd617b test / 44b2b9d docs confirmed / 9ba6384 fix / 8796a9f proof  -- Task 6 AUD-TX-016
d142214 fix / a831f95 proof                                         -- Task 7 AUD-TX-018 (24-03 had confirmed it)
018740a fix / 20e1a1d proof                                         -- Task 8 AUD-TX-030
a9da81c test / e9bb65b docs confirmed / b85880f fix / 2c733da proof -- Task 9 AUD-BUY-018

## Design facts Tasks 10-12 rely on (beyond handoff.md's list)
- Task 6: ChainConfig.gas and StrategyChainConfig.gas carry priorityFeeStepWei / priorityFeeFloorWei (registry,
  readChainGweiWei PRIORITY_FEE_STEP_GWEI / PRIORITY_FEE_FLOOR_GWEI). buildReconcileConfig(env, sellGasLimit,
  maxRetries, leg, chain) now REQUIRES the chain (throws "no tip schedule for chain X" without it). Attempt n bids
  floor + n x step (then max(market), then the clamps). Any hand-built test chain needs the schedule:
  test/helpers/strategyChain.ts STRATEGY_CHAIN has it; ETH_TIP_SCHEDULE for ETH-sized mock fixtures.
  Defaults ETH 1/1, BSC 0.1/0.1, BASE 0.01/0.01, ARB 0.01/0.01 gwei.
- Task 7 CREATED replacementBid (Task 10 must REUSE it, never a second factor; Task 10's verify greps txSettle.ts
  for 1.125/1125n/12.5 outside comments): reconciliation.ts `replacementBid(previous: FeeBid, market: FeeBid,
  ceilings: BidCeilings {tipWei,totalWei}, feeMarket: 'eip1559'|'legacy'): {kind:'bid',bid} | {kind:'below-bump',
  field, neededWei, capWei}`; constants REPLACEMENT_BUMP_NUM 9n / DEN 8n, bumped() rounds up. Task 10 adds the
  `{ takeover: true }` mode there (anti-rug total ceiling; tip ceiling lifted only as far as the bump needs).
  Also attemptBid(a, market, {wei,knob}, feeMarket) (throws types.ts ReplacementBelowBumpError(nonce, blockedBy,
  msg)); FeeBid type; AttemptContext.previousBid / tipCapWei / tipCapKnob; SubmitResult.bid; the helper keeps
  lastSignedBid {nonce,bid} and passes previousBid on a same-nonce retry; passthrough + bloxroute price through
  attemptBid (Flashbots does not: a bundle is not a mempool replacement).
- ALERT CHANNEL QUIRK: the strategies call submitWithReconciliation with alert = undefined (a no-op), so its own
  alert() calls (ceiling-hit, unaffordable, reverted...) reach no operator; the operator channel is
  broadcast.finality.alert (sendTxWithRetry fills it: sendCtxAlert). Task 7's below-bump alert uses
  `broadcast?.finality?.alert ?? alert`. Pre-existing for the other helper alerts: NOT changed (would change
  recordings and double alerts with callers). Worth a note in the SUMMARY / possibly a finding check by Task 10-12.
- Task 8: Flashbots legacy branch gasPrice = market gas price + a.priorityFeeWei (clamped), legacy chainPriority =
  scaled gas price above market (>= 0), as passthrough/bloxroute.
- Task 9: BroadcastHandle.rebuild (sendTxWithRetry sets it to the caller's builder ONLY when handle.leg === 'buy');
  reconciliation.ts attemptRequest(a, first, broadcast): attempt 0 signs the first build, later attempts sign the
  rebuilt calldata (same to/value or it throws; first build's gasLimit kept). bot.ts SNIPE_DEADLINE_SEC 60 /
  freshSnipeDeadline(); V2, V3 snipe and deliberate-private builders take a fresh deadline per build and set
  intent.deadlineTs and buyFinalityWatch.setDeadline (only ever later). Sells keep one build (not in scope).
  Consequence: an escalation no longer dies at attempt 2-3 on an expired deadline; it runs to its attempt budget
  (mev.escalation.budget-exhausted). Tests waiting for "the escalation ending" must accept budget-exhausted.

## Evidence and items for the final SUMMARY (carry ALL of handoff.md's items too)
- Decisions (D-68 item 4, record in SUMMARY Decisions):
  * Task 6: the global MEV_PRIORITY_FEE_STEP_GWEI is DELETED (code, config.ts key list, .env.example,
    test/.env.test), not kept as an alias/fallback (a dead knob is the AUD-TX-010 class; AC-69). For 24-14: its
    preflight stale-key flag should name it alongside MEV_MAX_PRIORITY_FEE_GWEI (pointing to
    <PREFIX>_PRIORITY_FEE_STEP_GWEI). Safe for money: the bot is off until R10, whose preflight runs 24-14's flag.
  * Task 6: the plan said 5 recordings carry AUD-TX-016; there were 6 (bloxroute-v2-buy, -v3-buy, -full-sell,
    public-v2-buy, -v3-buy, -full-sell); all 6 re-recorded, tag removed.
  * Task 7: replacementBid applies to the public/relayed strategies (passthrough, bloXroute), not Flashbots
    (24-03's AUD-TX-018 triage: bundles are not replacements; Task 7's files leave flashbots.ts out). The tip cap
    of a replacement is the leg's tip ceiling or, below it, the affordability bound (safer: a replacement never
    spends past the reserve). Task 7 CREATED replacementBid (the SUMMARY must say so).
  * Task 9: the per-attempt rebuild is limited to buys (leg 'buy'); exit sells keep one build (their deadline reuse
    is a sibling of AUD-BUY-018 outside its slice; AUD-TX-029's test pins one sell deadline across attempts).
- Per-chain defaults chosen (Task 12 acceptance: list them): tip floor/step ETH 1/1, BSC 0.1/0.1, Base 0.01/0.01,
  Arbitrum 0.01/0.01 gwei (non-ETH "confirm before enabling this chain"); ceilings from handoff.md.
- Mutation REDs (logs in p12/): T6-M1 missing-schedule-falls-back-to-eth (unit inclusionReconciliationConfig, the
  throw case) RED; T7-M1 legacy-cap-below-bump-still-sent (AUD-TX-018 plain case) RED; T9-M1
  rebuild-may-change-target (unit attemptRequest) RED. All files restored sha-equal.
- New test files (list under their own SUMMARY heading for 24-15's AC-10 run): test/realpath/triage/AUD-TX-016.test.ts,
  test/realpath/triage/AUD-BUY-018.test.ts, test/unit/mevStrategies/replacementBid.test.ts,
  test/unit/mevStrategies/attemptRequest.test.ts; converted: AUD-TX-018.test.ts (+1 plain case),
  riskAndFees.test.ts (AUD-TX-030 claim). Executor 1's: AUD-TX-007/027/021/010/019 tests, gasPriceCeiling.test.ts.
- Timing: AUD-BUY-018 test measured 12.8 s alone, own 60 s limit (comment in the file).
- ISSUE (unexplained, record honestly, not dismissed): during Task 7 one unit+integration run failed
  test/unit/rails/dotenvSrcSkip.test.ts "(f) production path without VITEST" once; its failure text was lost
  (my grep filter). The rail ledger of that run (run-20261118T013503-13096-928e1f) has kind counts identical to two
  passing full runs (426 worker-start, 110 net-allow, 7 notifier-refused, 16 net-deny...; no telegram allowed).
  Four later runs (alone, then three full unit+integration) passed. The test spawns a ts-node child that loads
  src/config.ts + src/utils/notifier.ts with a fake .env (110 s child limit); Task 7 changed neither. Cause not
  established; flag it for 24-15's AC-10 repeat. LESSON: always write full run output to a file.
- ISSUE carried from executor 1: a57e082 lacks the Co-Authored-By/Claude-Session lines (not amended).
- Gate runs of executor 2 (all on Node 22): full realpath after Task 6: 125 files 649/650 -> fixed; after Task 7:
  125/651 all pass; after Task 9: 126 files 651/652 -> the AUD-TX-018 setup fact fixed (AUD-TX-018+AUD-BUY-018
  3/3). Unit+integration 160 files 1448/1448 after Tasks 7, 8, 9 (+3 new attemptRequest tests after). tsc x3 clean,
  both mock gates 0, red-proof manifest MANIFEST-OK rows 36, census 23 sites (locked 11, unknown 0, floor 22),
  check-commit-taxonomy PASS after every commit.

## Next (for executor 3)
1. Task 10 in full as the plan says (AUD-EXIT-010 RED first; refactor txSettle + PUBLIC_TX_WAIT_MS; AUD-TX-002
   passthrough commit then IMMEDIATELY the D-57/D-58 takeover commit; census-locked-after-passthrough=<n> line into
   24-12-SUMMARY.md right after the passthrough commit; the SUMMARY is later EDITED around that line, never
   overwritten). Build on 24-05's lending contract (orchestrator notes for 24-12). PUBLIC_TX_WAIT_MS is a new
   global key: env matrix needs the 2-pass re-record (first pass fails by design ~123 tests; second passes).
2. Task 11 AUD-BUY-025, Task 12 AUD-EXIT-009 (+ AUD-EXIT-010).
3. Once at the end: flip gate --head --since 4634e75; then ONE `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>`;
   no AC-10 runs. SUMMARY (edit around the census line), STATE/ROADMAP commit.
Useful tools in this folder: lib.cjs edit() (CRLF-safe exact replacement; all-or-nothing per call), mutate.cjs
(spec JSON: name, project, tests, edits find/replace; restores sha-equal), recdiff.cjs (recording diff: time-only vs
other lines), pin.sh (the root-pin guard + PIN-OK). Long runs: redirect to a file in p12/ and, if the harness
backgrounds them, wait with `until grep -q "project realpath finished" <log>; do sleep 10; done`.
