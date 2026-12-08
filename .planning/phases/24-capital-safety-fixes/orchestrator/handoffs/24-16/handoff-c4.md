# 24-16 hand-off c4 (fifth executor, continuation 4, 2026-11-19): run 1's two failures were one test DEFECT, repaired; end gate passed again; Task 8 is returned again

Why I stopped: the plan's own blocking-human checkpoint (Task 8: the operator runs the post-fix fork
replay twice), repeated after a Task 9 repair. Everything is committed; only the operator's
never-staged `.planning/config.json` and `.planning/state.json` are modified. `src`, `scripts`,
`dashboard` are clean. Plan base still `98059ff3748707d2efc347b529ac9bc706fc42d3`.

## What the operator's run 1 showed (2026-11-19, 19:00 local)

Report `C:/Users/jackc/csb-fork-run/postfix-run1.json` (its --check-secrets printed clean; run 2 never
ran because the `&&` chain stopped). Wrapper: verdict untouched, child exit 1, manifest equal, ledger ok,
run vpu-20261120T000046-22524-560be4. 6 tests: 4 passed (LADYS-routine, V3-routine, HORSE-antirug,
APPROVAL), 2 failed:

- POSTFIX-V3RUG-antirug (test file :670, "at least one captured V3 rug reached its anti-rug exit:
  expected 0 to be greater than 0"). All three items have `outcome: "error"`, `stage: "buy"`:
  - eth-v3-agi.json, forkBlock 25905048, pinnedBaseFeeWei 164141715: "Transaction maxFeePerGas
    (1328283430) is too low for the next block, which has a baseFeePerGas of 10000000000"
  - eth-v3-decist.json, 25905450, pinned 136013420: maxFeePerGas 1272026840
  - eth-v3-kek.json, 25902449, pinned 85192000: maxFeePerGas 1170384000
- POSTFIX-TAXED-routine (:726, "at least one taxed candidate was bought and sold through the
  production exit: expected 0 to be greater than 0"). All four candidates `outcome: "buy-failed"`
  with the same refusal: 0xfAd45E47..., 0xA2b4C0Af..., 0x45804880... at 26417187 (pinned 574888389,
  cap 2149776778) and 0xa7DE0873... at 25867187 (pinned 45154251, cap 1090308502).

## Cause and classification: test DEFECT (fee setup), one cause for both

`preparePinned` sets the next block's base fee to 10 gwei after every pin (D-97). The test's own sends
(the buys, and the V3 path's WETH wrap and approve) named no fee, so ethers capped them at
2 x the LATEST block's base fee + 1 gwei, and right after a pin the latest block is the pinned one.
Every refused cap is exactly 2 x pinnedBaseFeeWei + 1e9 (agi: 2 x 164141715 + 1e9 = 1328283430). The
failing fixtures are pinned at 0.045 to 0.575 gwei blocks; the passing cases' pins were 88 gwei
(LADYS, APPROVAL), 28 gwei (V3-routine) and 8.4 gwei (HORSE), whose caps cleared 10 gwei by chance.
Not a fork ANSWER: no scenario reached production code; the node refused the test's buy before it ran.
24-04 bought the same taxed candidates at the same blocks without the override (24-FORK-RESULTS.json
D-34: held, taxBps), and 24-04 repaired the same refusal class once already (2201e23, impersonated
sends). Production sends were never affected: they run after the buy's block, whose base fee is the set
one (run 1: the exit approvals carried 21 gwei = 2 x 10 + 1). The removal replay was already safe
(forkKit replayTx prices from nextBlockBaseFee). Not D-55 (three V3 rugs are captured) and nothing
here bears on a D-49 premise.

## The repair (687485a)

`test(24-16): repair production-sell-replay.fork.test.ts (test-side buys priced from the pinned block,
below the set 10 gwei base fee)`:
- test/fork/phase24/forkKit.ts: new `forkSendFees(provider, setNextBaseFee = 0n)` = 2 x max(nextBlockBaseFee,
  setNextBaseFee) + FORK_DEFAULT_PRIORITY_FEE (1 gwei); the price paid is still base + tip, only the cap
  moves. `v2Buy` takes an optional `fees` argument (the 24-04 callers pass none and are unchanged).
- test/fork/phase24/production-sell-replay.fork.test.ts: `testSendFees = () => forkSendFees(provider,
  FORK_BASE_FEE_WEI)` on every test-side send (four v2Buy calls; the V3 wrap, approve and
  exactInputSingle); header note. No assertion changed, no case skipped; the passing cases pay the same
  effective price as in run 1 (base + 1 gwei tip).
- test/unit/forkKit.test.ts: 3 new offline cases (30/30): the floor with run 1's agi numbers, the
  follow-the-next-base-fee and no-floor cases, and v2Buy signing the given fees (read from the signed
  bytes at eth_sendRawTransaction on the fake node). Mutation REDs: forkSendFees without the floor ->
  "expected { maxFeePerGas: 1328283430n, ... } to deeply equal { maxFeePerGas: 21000000000n, ... }";
  v2Buy dropping its fees -> "expected 1328283430n to be 21000000000n" (run 1's exact refused cap,
  reproduced offline).
- tsc clean on tsconfig.json, tsconfig.fork24.json, tsconfig.bot.json, dashboard/tsconfig.json. The fork
  file without ETH_FORK_RPC_URL exits 1 naming it (AC-52). That run also prints Vitest's "No test files
  found": diagnosed, it is how Vitest 4.1.1 reports a global setup that throws before any file runs
  (`vitest list --filesOnly --project fork <file>` collects the file; the untouched 24-04 file
  od14-sell-floor-replay.fork.test.ts prints the same line).

## End gate (D-61 (e)): ran again, because test/ changed and the gate reads it

The gate's unit project runs test/unit/forkKit.test.ts and its tsc runs cover test/fork, so it ran
again at HEAD 687485a: outdir
`C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/gate-24-16-c4/`
(GATE-RESULT.json there, scratch). `GATE_FAIL=0`; 304 files (unit 129, integration 36, realpath 139),
2260/2260 (2257 + the 3 new), 0 failed, 0 unhandled errors; verdict `untouched`, manifest `equal`,
ledger `ok`, run `vpu-20261120T001246-14136-59319d`, nonLoopbackAllowed 0, telegramAllowed 0; suite
report sha256 65be16202f842fa41933bb5ca7ebaa7a796dd624265b1b010064aab3dee0b4bd; recordings compared ok;
both mock gates ok; census 25 sites (locked 13, unlocked 12, unknown 0, dead 0), floor 24; red-proof
manifest ok; commit taxonomy ok; check.ts triage `RESULT PASS fail=0 pending=0`; phase24 --through-wave
B `RESULT PASS fail=0 pending=26`; src/scripts/dashboard clean. This supersedes c3's gate at 1bbeba8.
Flip gate not re-run: no src/ change since c3's flip judgment (D-61 (f)).

## THE OPERATOR COMMAND (Task 8 again), unchanged from handoff-c3.md (re-checked)

Re-checked at 687485a: the manifest path is 24-BASELINE.json `manifest` and the file's sha256 is
27a71676ba06d31eb768ff778aa59dbcd361337e993902999abaf7a4555796d0 (as recorded); the scripts and the test
path exist; the `rm -f` of both reports is in it.

```
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && read -rs ETH_FORK_RPC_URL && export ETH_FORK_RPC_URL && export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" && mkdir -p "$HOME/csb-fork-run" && rm -f "$HOME/csb-fork-run/postfix-run1.json" "$HOME/csb-fork-run/postfix-run2.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts --reporter=verbose --reporter=json --outputFile.json="$HOME/csb-fork-run/postfix-run1.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts --reporter=json --outputFile.json="$HOME/csb-fork-run/postfix-run2.json"; node node_modules/ts-node/dist/bin.js scripts/fork-results-extract.ts --check-secrets "$HOME/csb-fork-run/postfix-run1.json" "$HOME/csb-fork-run/postfix-run2.json"; unset ETH_FORK_RPC_URL
```

Expected: two `verify-prod-untouched: verdict: untouched | ... manifest: equal | ledger: ok` lines with
Vitest summaries of 6 tests each, then `clean` for both reports. Longer than run 1 (217 s): the V3 rug
and taxed loops now run their full exits (three V3 rugs; four candidates x two exits, each with its
re-check settles), so expect roughly 10 to 30 minutes in all.

## What Task 9+ must do (unchanged from handoff-c3.md "What Task 9+ must do", plus)

1. Read both reports only after both print `clean`; check both runs have the same six tests and case ids.
2. If a case fails again, classify by the repair route as before. Watch first: a V3 rug item stopping
   at `removal-replay` or `antirug-exit` with a node refusal is still a test defect; an anti-rug sell
   that reverts in the drained pool is the recorded D-59 answer (V3: no reason string), not a failure.
   `completed` counts an item once its exit is recorded, reverted or not.
3. Then handoff-c3.md steps 3-5 (fork-results-extract to 24-FORK-POSTFIX.json, the premises rows, the
   SUMMARY with every agent's items including this file's deviation and D-99 below, STATE, ROADMAP).

## For the SUMMARY (this agent)

- Commit: 687485a test(24-16): repair production-sell-replay.fork.test.ts (...).
- Deviation [Rule 1 - Bug, test-only]: the replay's test-side buys were priced from the pinned block
  (defect introduced with D-97 in 1bbeba8); repaired in 687485a; Task 8 repeated.
- Decision D-99 (executor): the repair puts explicit fee fields on the test's own sends (forkSendFees,
  floor = the set base fee) instead of dropping D-97 or mining a block after the pin. Dropping D-97 would
  bring back the pinned fee market in front of the production ceilings that D-97 exists to avoid.
  Mining a block would move the HORSE/V3 rug timestamps (setNextTimestamp t0+1 directly after the pin).
  The chosen repair changes only the cap on test-side sends; production pricing is untouched. Next free
  number: D-100.
- Test files: test/unit/forkKit.test.ts gains 3 cases (converted file for the AC-10 list);
  test/fork/phase24/production-sell-replay.fork.test.ts already listed as new.
