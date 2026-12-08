# 24-27 slice 4 hand-off: Task 2, CR-05 (AUD-EXIT-030) and CR-06 (AUD-EXIT-031) fixed per D-250; WR-17 gone

No STOP. Both findings got a RED test, were fixed in one behavior commit and are triaged `fixed`. Triage
RESULT PASS. No new finding.

## Commits

- adb42388 test(24-27): AUD-EXIT-030 RED (8 claims; triage confirmed)
- 19f7e3d5 test(24-27): AUD-EXIT-031 RED (1 claim; triage confirmed)
- 10c6d854 behavior(24-27): the V2 public fallback floors at the net-of-tax sell quote and refuses to send when that floor is 0, for every exit reason, keeping the position held and armed (Fixes: AUD-EXIT-030, AUD-EXIT-031; with both conversions)
- 436754b5 docs(24-27): AUD-EXIT-030 and AUD-EXIT-031 triage fixed
- this hand-off (docs)

Fix SHA for 24-29 (closes T-24-11805): 10c6d85482d418978cd071312abfbed9bbbdaa3d.

## Findings

- Fixed: AUD-EXIT-030 (CR-05), AUD-EXIT-031 (CR-06), both by 10c6d854. WR-17 is gone: computePublicMinOut
  and its clamps are deleted (it is not a register finding of its own).
- New: none.

## What the fix does (src/exitEngine.ts)

- executePublicFallbackSell takes the position `ref`. Its first floor, its post-approval requote (D-32) and
  its anti-rug rebuild are floorFromQuote(sellQuoteForFloor(held), the reason's slippage in bps): the held
  amount net of the measured sell tax, or the chain maximum.
- A 0 or failed quote, or a floor that rounds to 0, sends nothing. It logs exit.sell.no-floor (stage
  `v2-public-fallback` or `v2-public-fallback-requote`) and returns `{ sent: false, cause }`. The caller ends
  the exit through nonClosing as `'v2-fallback-no-floor'`, with countsAsFailure attempt.signedAny, exactly
  as the V3 branch does. There is a new NonClosingReason and alert text ("V2 public fallback has no usable
  floor"). The rebuild throws instead of building a 0-floor sell. `grep -c v2-fallback-no-floor` prints 3.

## What the next slice needs

1. Slice 5 = Tasks 3-4 as planned. HEAD is this hand-off's commit.
2. The V2 fallback now returns `{ sent, hash | cause }` like the V3 one. If a later task touches either
   fallback, it should keep the two branches in fullSellLocked alike.
3. Nothing was re-recorded: the scenarios ran 22/22 with no recording change, so there was nothing to
   classify.

## Decisions and deviations

- D-460: computePublicMinOut is deleted outright (the plan allows deleting its two 0 branches; the review
  says "or the function"). No caller was left. Its unit test test/unit/exitEngine/computePublicMinOut.test.ts
  (7 tests) is deleted with it. Its IN-03 and AUD-EXIT-026 properties are floorFromQuote's now
  (test/unit/minOut.test.ts), and its two 0 cases were the bug. The three stale `computePublicMinOut` mock
  keys (botWiring, snipeFailClean, inclusionReconciliation) are removed. This is why unit + integration
  read 1514, where the last slice read 1521.
- D-461: the V2 fallback passes the reason's slippage to pctToBps with no clamp (WR-17). floorFromQuote
  refuses anything outside 1..9999 bps, so an out-of-range value is a refusal and never a 0 floor. The V3
  fallback's clamp is left alone (not in this task).
- D-462: how AUD-EXIT-030 reaches each reason. stop-loss calls executeFullSell directly, as AUD-EXIT-010
  does. operator-sell and operator-emergency go through the real dashboard routes. anti-rug comes from a
  real 95 percent liquidity pull with live anti-rug. The fallback's quote fault is a getAmountsOut read
  handler that turns on once exit.private.not-landed is logged, as AUD-EXIT-007's V3 one does. Each reason
  gets two cases, a quote of 0 and a quote of 1 wei (the floor rounds to 0).
- D-463: how AUD-EXIT-031's RED fails. The router read models the 7 percent tax. Under the bug the
  gross-floor sell's gas estimate reverts with INSUFFICIENT_OUTPUT_AMOUNT, so the sell is never signed and
  the exit ends `exit-error`; the review's "mines and reverts" does not happen. A temporary log capture,
  reverted and never committed, showed this: exit.fallback.public.submit, then exit.full.failed with that
  revert, then exit.failed.held exit-error.
- D-464: a fallback quote that throws (for example an RPC error) now ends as a `v2-fallback-no-floor`
  refusal, through sellQuoteForFloor's catch, as on V3. Before, the getAmountsOut throw ended as exit-error.
  Both are counted failed exits on a held position.
- Deviation (caught before the commit): in my first draft the fix still returned the bare hash on success.
  tsc caught it, but both new test files had passed anyway: the `!v2.sent` branch's balance-is-truth close
  of a sold position hid it. The fix commit therefore adds success-path pins to AUD-EXIT-031
  (executeFullSell returns true, and the sell row carries the fallback's hash) and a false return to
  AUD-EXIT-030's stop-loss cases.
- D-59: no realpath case pinned the old 0-floor V2 public sell into a drained pool. The only pin was the
  deleted unit file's `computePublicMinOut(0n | 1n, 15) === 0n`, so no sibling case needed correcting.

## New and converted test files

- New and converted: test/realpath/triage/AUD-EXIT-030.test.ts, with 8 fixedBug claims:
  `v2-fallback-{stop-loss,operator-sell,operator-emergency,anti-rug}-{zero-quote,floor-rounds-to-zero}`.
  After each marker, refusalPins checks: one exit.sell.no-floor for the reason, with its cause; no fallback
  submit; exit.failed.held `v2-fallback-no-floor`; exit_failed_held with count 1; one alert; the monitor
  armed.
- New and converted: test/realpath/triage/AUD-EXIT-031.test.ts, with fixedBug
  `taxed-v2-fallback-gross-floor-reverts` (floor = the net quote less 500 bps; the sell executes; the
  position is sold).
- Deleted: test/unit/exitEngine/computePublicMinOut.test.ts. Changed: test/integration/anti-rug/botWiring.test.ts,
  test/unit/bot/snipeFailClean.test.ts, test/unit/mevStrategies/inclusionReconciliation.test.ts (mock key
  only).

## Tests run (Node 22.16.0)

- RED, at the fix's parent: AUD-EXIT-030 8/8 and AUD-EXIT-031 1/1, every knownBug observed.
- Fixed and converted: both files 9/9, 0 unhandled.
- Sibling fallback and anti-rug tests: 41 files, 206/206, 0 unhandled. Files: exitAttemptKillPoints,
  exitPricing, nonceLock; AUD-ANTIRUG-002/-003/-004/-018/-038; AUD-API-001/-002/-003/-004/-008/-015/-016/-017;
  AUD-DB-003; AUD-EXIT-001/-004/-006/-007/-010/-011/-014/-021/-022/-026/-030/-031/-032/-045;
  AUD-SCRIPTS-018 (OD-14/D-59); AUD-TX-002/-029/-031/-032/-036/-040/-049/-050/-051.
- test/realpath/scenarios alone: 4 files, 22/22, nothing re-recorded.
- unit + integration: 165 files, 1514/1514 (1521 less the 7 deleted tests), 0 unhandled.
- Whole realpath project: 224 files, 944/944, 0 unhandled (311 s).
- tsc on tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json: 0 errors. check-realpath-mocks: 0
  violations. Triage: RESULT PASS stage=triage fail=0 pending=0. No fork test was run. No background run of
  mine is left running.
