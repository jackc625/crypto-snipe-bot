# 24-16 hand-off c3 (fourth executor, continuation 3, 2026-11-19): Task 7 done, end gate passed; the Task 8 operator checkpoint is returned

Why I stopped: the plan's own blocking-human checkpoint (Task 8: the operator runs the post-fix fork
replay twice). Everything is committed; only the operator's never-staged `.planning/config.json` and
`.planning/state.json` are modified. `src`, `scripts`, `dashboard` are clean.

## Plan base and gates

- Plan base: `98059ff3748707d2efc347b529ac9bc706fc42d3` (unchanged).
- End gate `wave-gate.sh B` ran ONCE, at HEAD 1bbeba8 (Task 7's commit, the last code commit):
  outdir `C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/gate-24-16-c3/`
  (GATE-RESULT.json there; scratch, not committed: the wave gate 24-20 commits wave C's record).
  `GATE_FAIL=0`; 304 files (unit 129, integration 36, realpath 139), 2257/2257 tests, 0 failed,
  0 unhandled errors (the 8 "unhandled" matches in the log are test names); verdict `untouched`,
  manifest `equal`, ledger `ok`, run `vpu-20261119T205506-2488-c5528f`, nonLoopbackAllowed 0,
  telegramAllowed 0; suite report sha256 62b5f5d4d84bd709749e429226649e2044a10d6b5baec7bea728a4231737fb5c;
  check-recordings-compared ok; both mock gates ok; census ok; red-proof manifest ok; check-commit-taxonomy
  ok; check.ts triage `RESULT PASS fail=0 pending=0`; phase24 --through-wave B `RESULT PASS fail=0
  pending=26`; src/scripts/dashboard clean. AUD-TESTI-035's dotenvSrcSkip file passed in this run.
- Flip gate, judged on that same report (no extra suite run): `check-knownbug-flips.ts --report
  <outdir>/vitest.json --since 98059ff...` -> `FLIPS OK named=AUD-BUY-029,AUD-EXIT-001,AUD-EXIT-004,
  AUD-EXIT-006,AUD-EXIT-011,AUD-EXIT-024,AUD-EXIT-026,AUD-TX-032 flipped=` (35 non-merge commits).
  This covers the export-only refactor 0b25e70 (HEAD's src tree is its tree): the plan's Task 7
  acceptance "the full realpath suite and the flip gate pass at it".
- Census at HEAD: 25 transaction-signing sites (locked 13, unlocked 12, unknown 0, dead 0), floor 24
  (unchanged by this executor; the Wave C gate ratchets to 25).
- Because Task 9 changes no code unless the operator's replay shows a test DEFECT, the operator's
  replay and this gate test the same code. If Task 9 makes a `test(24-16): repair ...` commit, the end
  gate must run again after it (code under test/ changed).

## Commits by this executor (unpushed)

| sha | what |
|-----|------|
| 0b25e70 | refactor(24-16): export buildV2SellTx, buildV3SellTx, routineSellFloor (+RoutineFloor), ensureApproval (+ExitSettleOpts), ANTIRUG_PRIVATE_MIN_OUT from src/exitEngine.ts; export keyword and a doc line only |
| 1bbeba8 | test(24-16): test/fork/phase24/production-sell-replay.fork.test.ts (six cases), test/fork/phase24/forkCaptureRelay.ts (the relay hop), test/unit/forkCaptureRelay.test.ts (its offline unit), forkResults.ts id rule widened, tsconfig.fork24.json includes the unit file |
| (this) | docs(24-16): this hand-off |

Earlier agents' commits: see handoff-c2.md (8 findings fixed and proven: AUD-EXIT-001, -026, -006,
AUD-TX-032, AUD-EXIT-004, AUD-BUY-029, AUD-EXIT-024, AUD-EXIT-011; records in proofs/wave-C/).

## What the replay does (for Task 9's reading of the reports)

Each case validates its fixtures, pins with pinFork, runs `prepareFork`, sets the next block's base fee
to 10 gwei (recorded as `fork.setBaseFeeWei` beside `fork.pinnedBaseFeeWei`), buys test-side (as 24-04),
then exits through production code in fullSellLocked's order: `routineSellFloor` (routine only; V2 net
of `sellTaxBps` or the chain maximum), `ensureApproval` inside `withNonceLock` with
`nonceLockOptsForExit(reason,'approve')` (calls `approvePrivatelyLocked` on `exitLegForReason`), the
D-32 requote after an exit-time approval, `buildV2SellTx`/`buildV3SellTx` with the floor or
`ANTIRUG_PRIVATE_MIN_OUT`, `submitPrivateSell` (budget `privateAttemptBudget`, the anti-rug gas
multiplier, lane `nonceLockOptsForExit(reason,'sell')`, leg `exitLegForReason`), then `decodeReceipt`
against the wallet's balance change (V2: ETH incl. gas; V3: WETH). The chain context is the bot's own
ETH ChainConfig (`buildChainRegistry().get('eth')`, Flashbots) with `mevConfig.relayUrl` on
forkCaptureRelay. A private sell the relay's simulation refuses has its production-signed bytes sent to
the node directly (`exit.directNodeSend`: mined, status, nodeError). After each exit:
`settleRechecks` (mine confirmDepth+1 blocks, wait blockTimeMs + 3 s) so no inclusion re-check reads a
later pin or evm_revert as a reorg.

Per-case record fields: `exit.floor` / `exit.requote` (quote, floor, slippageBps), `exit.exitApproval`
(allowanceBefore/After, approvedAtExit, txs with fees vs leg ceilings), `exit.privateSell` (landed,
txHash, attemptsSigned), `exit.signedSell` (fn label: `v2-sell-fee-on-transfer-safe`,
`v3-multicall-exact-input-single`; selector; amountIn; amountOutMin; fees), `exit.sellReceipt` (status,
fees, withinLegTotalCeiling, withinLegTipCeiling), `exit.accounting` (decoderAmountOut,
decoderMatchesBalanceChange, decoderGasMatchesReceipt, proceedsAtLeastFloor, floorBelowProceeds),
`exit.relay` (callBundle, sendBundle counts, everyRequestSigned, txs with simulations and forward
errors), `exit.ops` (ctx.log ops, e.g. `warn:exit.sell-tax.assumed-max`), `exit.sellFinality`.
HORSE and V3RUG also record `approveAtBuy` (approvePrivately, as src/bot.ts approveAtBuy) and the
removal replay mode. TAXED records `buyTaxBps` and two exits (`measured-tax`, `chain-max-tax`).
POSTFIX-APPROVAL records `approval` and `allowanceEqualsHeld`. Loop cases record a per-item error as
`outcome: 'error'` with its `stage` instead of stopping.

Expected answers from the 24-04 hand-off (D-59): the HORSE and V3 rug anti-rug sells revert in a
drained pool at any floor (HORSE: TransferHelper: TRANSFER_FROM_FAILED; V3: no reason string) - recorded,
not a failure of the fix; the LADYS routine sell must execute with the fix's floor.

## What is proven without the fork, and what is not

Proven: tsc on tsconfig.json and tsconfig.fork24.json clean (the gate's three tsc runs too); the plan's
greps (pinFork, validateForkFixture, receiptDecoder, no skip construct); the run with no
ETH_FORK_RPC_URL exits 1 naming ETH_FORK_RPC_URL (AC-52, at the fork project's global setup);
the replay's commit changes no src file and the refactor touches only src/exitEngine.ts; the relay's
protocol fit with the real `@flashbots/ethers-provider-bundle` (simulate success / revert ->
firstRevert with `error`, sendRawBundle -> bundleHash and bundleTransactions[0].hash, forward exactly
once across the library send and the raw fanout, forward error recorded, stats -> error) by
test/unit/forkCaptureRelay.test.ts 5/5, with two named mutation REDs (no dedupe: "expected length 1 but
got 4"; revert result without `error`: "expected false to be true"); the unit file ran green in the gate.
Not proven (needs the operator's fork): the whole strategy loop against the Hardhat node (fee ceilings,
simulate via eth_call, forward, waitForHead, reconcile, the inclusion re-check settle), the real
token/pool answers, and the record shapes passing fork-results-extract. A failure there that never
reached its recorded outcome is a test DEFECT under Task 9's repair route.

## Executor decisions (for the SUMMARY Decisions and STATE; next free number after these: D-99)

- D-96 (capture seam): the plan names a test-only MEV strategy object "passed in the context as any
  strategy is"; the production code has no such slot (src/utils/txManager.ts createMevStrategy builds
  the strategy from ctx.chain.mevStrategy). The seam is the strategy's relay endpoint
  (mevConfig.relayUrl -> forkCaptureRelay). It keeps the plan's intent exactly (production builders,
  floors, leg ceilings, approval and signing; only the relay hop replaced; no src/ switch, flag or env
  key) and runs MORE production code (the Flashbots strategy itself), so it is the safer choice.
- D-97 (fork fee market): after each pin the next block's base fee is set to 10 gwei, so the
  production fee ceilings (ETH routine total 100 gwei) do not refuse a send because of the pinned
  block's own fee market, and both runs price identically (AC-53). Pool and token state are the pinned
  block's; both base fees are recorded.
- D-98 (operator line): the plan's Task 8 line, manifest path filled in, plus three safety parts taken
  from the 24-04 commands the operator ran (24-FORK-RESULTS.json `commands`): `cd` to the repo first,
  `rm -f` of any stale postfix reports before the runs (Task 9 can never read an old report), and
  `fork-results-extract.ts --check-secrets` on both reports in the operator's shell before any agent
  reads them (the JSON reports are written by Vitest directly, not through the redactor).

## Deviations (for the SUMMARY)

- New files beyond the plan's list: test/fork/phase24/forkCaptureRelay.ts, test/unit/forkCaptureRelay.test.ts.
- test/fork/phase24/forkResults.ts: recordForkResult's id regex now accepts lower-case letters after the
  first segment (the plan's ids, e.g. `POSTFIX-LADYS-routine`, which Task 9's verify reads, were refused).
- tsconfig.fork24.json: includes test/unit/forkCaptureRelay.test.ts (type-checked like forkKit.test.ts).
- Signed-call labels: the 50-letter router function name would be refused by fork-results-extract's 32+
  run rule, so calls are recorded as short labels plus their selector.
- The refactor's realpath and flip checks were judged at the end gate (same src tree) instead of a
  separate run (D-61 (f)); its pinning unit files ran at the commit (2 files 6/6).

## New and converted test files (AC-10 heading, add to the earlier agents' lists)

New: test/fork/phase24/production-sell-replay.fork.test.ts (fork project; the wave gate's AC-10 run
covers unit/integration/realpath, so this file's repeatability is the operator's two runs, AC-53),
test/unit/forkCaptureRelay.test.ts.

## THE OPERATOR COMMAND (Task 8), exactly as returned in the checkpoint

```
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && read -rs ETH_FORK_RPC_URL && export ETH_FORK_RPC_URL && export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" && mkdir -p "$HOME/csb-fork-run" && rm -f "$HOME/csb-fork-run/postfix-run1.json" "$HOME/csb-fork-run/postfix-run2.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts --reporter=verbose --reporter=json --outputFile.json="$HOME/csb-fork-run/postfix-run1.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts --reporter=json --outputFile.json="$HOME/csb-fork-run/postfix-run2.json"; node node_modules/ts-node/dist/bin.js scripts/fork-results-extract.ts --check-secrets "$HOME/csb-fork-run/postfix-run1.json" "$HOME/csb-fork-run/postfix-run2.json"; unset ETH_FORK_RPC_URL
```

The manifest path is 24-BASELINE.json `manifest` (sha256 27a71676...796d0). After pressing Enter the
operator pastes the archive RPC URL at the hidden prompt. Expected: two `verify-prod-untouched: verdict:
untouched | ... manifest: equal | ledger: ok` lines with Vitest summaries (6 tests each), then
`clean` for both reports from --check-secrets. Estimated 20-40 minutes in all (each run: Hardhat start,
about 12 archive pins, about 15 re-check settles of 15 s each).

## What Task 9+ must do

1. On "postfix done": confirm the operator's --check-secrets printed `clean` for both files (ask, or
   read the pasted output) BEFORE reading the reports; then read ~/csb-fork-run/postfix-run1.json and
   postfix-run2.json (through a filtering script: titles, states, counts, meta.forkResults; failure text
   only after redactForkSecret), check both runs have the same six tests and the same case ids.
2. Classify every failure by the repair route: a failure that never reached its recorded outcome (a
   fixture, setup, ABI, relay-protocol, FORK_FIXTURE_INVALID, timeout or record-refusal error) is a test
   DEFECT -> `test(24-16): repair <file> (<defect>)` keeping every asserted condition identical or
   stricter, then the end gate again (test/ changed) and Task 8 repeated; a recorded outcome that shows
   the production path does not execute is a fork ANSWER, never edited.
3. `scripts/fork-results-extract.ts --report <run1> --report <run2> --out
   .planning/phases/24-capital-safety-fixes/24-FORK-POSTFIX.json`; every case id the same forkBlock and
   result in both runs (a difference is diagnosed and re-run).
4. `premises` rows (one per case; suggested premise_row): POSTFIX-LADYS-routine -> OD-14 (D-28, the
   LADYS floored sell); POSTFIX-V3-routine -> OD-14 (D-28 on V3; 24-04 had no V3 routine row);
   POSTFIX-HORSE-antirug and POSTFIX-V3RUG-antirug -> OD-14 as re-ruled by D-59 (the drained-pool revert
   recorded, not handled); POSTFIX-TAXED-routine -> D-28+D-34 (and D-34 on OD-39 for the
   fee-on-transfer-safe call); POSTFIX-APPROVAL -> D-31 (no 24-04 row; say so). Any `contradicts` row:
   a blocking decision checkpoint to the operator, recorded verbatim as a D-xx fork re-ruling bullet
   (Task 9's exact form), before the plan is marked complete.
5. Then the SUMMARY (all agents' items: handoff.md, handoff-c1.md, handoff-c2.md, this file), STATE
   and ROADMAP as the plan notes say.
