# 24-27 slice 7 hand-off, half A (Task 7: the operator's mainnet-fork replay line)

Executor: sequential, main working tree, Node 22.16.0. Base 2ddab63b. No src/ change. No fork test run, no fork
RPC touched. The plan's checkpoint (Task 7, checkpoint:human-action) is returned after this hand-off's commit.

## Commits (2ddab63b..)

- f3dd045d test(24-27): fork capture relay withholdNext (additive, self-tested)
- c8df9aac test(24-27): the fork replay exercises the 24-26 and 24-27 sell path; GAPFIX-LADYS-withheld; OD-14 anti-rug
  cases record the D-59 revert
- this hand-off (docs)

## Findings fixed

None in this slice (all 17 planned findings plus AUD-ANTIRUG-038 and AUD-EXIT-047 were fixed by slices 1-6). No new
finding registered.

## What changed in the fork files

test/fork/phase24/production-sell-replay.fork.test.ts (`productionExit`, every exit of every case):
- Runs under its own give-up signal: `exitGiveUpMs(ctx, reason)` (AUD-EXIT-032), passed to the approval's and the
  sell's lock acquisitions the way executeFullSell passes the watchdog's signal. Record `watchdog`: `giveUpMs`,
  `gaveUp`, `endedInsideBound`, `longerThan60s`.
- The private sell gets fullSellLocked's no-double-sell guard as `submitPrivateSell`'s `afterMiss` (AUD-EXIT-034):
  `reconcileInclusion` of the last broadcast attempt, then the balance re-read, inside the sell's lock hold. Record
  `guard`: `lockHolderOp` (the lock holder seen from inside the guard), `reconciled`, `reconOutcome`, `held`.
- When the private sell did not land, `fallback` records the public fallback's floor decision. It uses the pieces
  executePublicFallbackSell(V3) uses (those two are not exported): `sellQuoteForFloor` of the held amount (net of the
  position's sell tax), then `floorFromQuote` at `fallbackSlippagePct(reason)`. V3 clamps the percent to 0..99. A
  failed or 0 quote, or a FloorRefused, gives `decision: 'refused'` (D-250). Otherwise it gives
  `decision: 'floored'`, with `floorNonZero` and `floorAtMostQuote`. Nothing is signed.
- Every signed private attempt is compared. `attempts` records `signed`, `sameExceptDeadline`, `deadlinesRise`,
  `sameNonce`, `tipsRise`, and `each` (call, withheld, forwarded) (AUD-EXIT-035). It records no wall-clock value.
- `privateSell.missed` is recorded (AUD-EXIT-047's PrivateSellResult.missed).
- The direct node send of the refused bytes, step (6), is skipped when the relay withheld attempts.
- New case GAPFIX-LADYS-withheld (LADYS, settledForkBlock 17216118). It runs buy, approve-at-buy, snapshot, then two
  trailing-stop exits from the same state:
  - `first-attempt-withheld`: the relay withholds 1 attempt.
  - `every-attempt-withheld`: the relay withholds `privateAttemptBudget` attempts (2 at test/.env.test).
test/fork/phase24/forkCaptureRelay.ts: `withholdNext(n)` / `withholdRemaining()`. The next n distinct transactions
eth_sendBundle receives are accepted with a bundleHash and never forwarded, and neither is any repeat of them. Each
RelayTx has `withheld`. The offline unit is a new case in test/unit/forkCaptureRelay.test.ts.
test/fork/phase24/od14-sell-floor-replay.fork.test.ts: horse-antirug and v3-rug now assert only that each item ran
and was recorded (D-59). The 0-floor revert stays data (`antirugZeroFloorReverted`). ladys-routine keeps its
assertions.
scripts/fork-results-extract.ts: unchanged (it accepts the new shapes, rehearsed below).

## THE OPERATOR LINE (Task 7), exactly as returned in the checkpoint

```
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && { [ -n "$ETH_FORK_RPC_URL" ] || { read -rsp "Archive RPC URL (hidden): " ETH_FORK_RPC_URL && echo; }; } && export ETH_FORK_RPC_URL && export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" && mkdir -p "$HOME/csb-fork-run" && rm -f "$HOME/csb-fork-run/gapfix-run1.json" "$HOME/csb-fork-run/gapfix-run2.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts test/fork/phase24/od14-sell-floor-replay.fork.test.ts --reporter=verbose --reporter=json --outputFile.json="$HOME/csb-fork-run/gapfix-run1.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts test/fork/phase24/od14-sell-floor-replay.fork.test.ts --reporter=json --outputFile.json="$HOME/csb-fork-run/gapfix-run2.json"; node node_modules/ts-node/dist/bin.js scripts/fork-results-extract.ts --check-secrets "$HOME/csb-fork-run/gapfix-run1.json" "$HOME/csb-fork-run/gapfix-run2.json"; unset ETH_FORK_RPC_URL
```

What each part does:
1. `cd` to the repository.
2. The archive URL: if ETH_FORK_RPC_URL is already exported in the shell it is used. Otherwise a hidden prompt reads
   it (nothing is echoed). Only the shell holds it, never .env, and the fork tests read only this variable.
3. Node 22.16.0 by absolute path (no nvm use).
4. The report folder, and `rm -f` of any old gapfix report, so an old report is never read.
5. Run 1. verify-prod-untouched wraps Vitest's fork project:
   - `--manifest`: data/ must equal the 2026-11-14 baseline manifest.
   - `--require-ledger --expect-projects fork`: the rails ledger must show this run's fork worker, with no
     non-loopback and no Telegram traffic allowed.
   - `--redact-fork-url`: the URL and its parts are removed from all output.
   - The two files run against one local Hardhat fork at 127.0.0.1:8545, with the fork-only Hardhat key.
   - Output: verbose console plus a JSON report.
6. `&&` run 2: the same, JSON report only (repeatability, AC-53). It does not run if run 1 failed.
7. `--check-secrets` on both reports in the operator's shell, before any agent reads them. It prints `clean`,
   `MISSING` or `REFUSED` per file.
8. `unset` the URL.

Have ready: a mainnet archive RPC URL (the same kind 24-16 used, any archive provider). Paste it at the hidden prompt,
or `export ETH_FORK_RPC_URL=...` first. Git Bash, from anywhere (the line does its own `cd`). The bot stays off: the
line starts no bot process, signs only with the Hardhat fork key, and sends only to the local fork.

How long: about 30 to 60 minutes for both runs. 24-16's pair took 10 to 30 minutes for 6 tests. Each run now has 10
tests (7 + 3): the OD-14 file, and GAPFIX-LADYS-withheld, whose withheld attempts each wait out a 45 s confirm window
with no block arriving, plus the guard's 45 s reconcile.

Result when it passes:
- Two lines `verify-prod-untouched: verdict: untouched | run vpu-... | child exit 0 | manifest: equal | ledger: ok | summary ...`.
- Each run's Vitest summary shows `Test Files  2 passed (2)` and `Tests  10 passed (10)`.
- Then `clean` for gapfix-run1.json and gapfix-run2.json.
- The reports are in `C:/Users/jackc/csb-fork-run/` (`$HOME/csb-fork-run/gapfix-run1.json`, `gapfix-run2.json`).

### Expected result per case (from 24-FORK-POSTFIX.json and 24-04's records; every case at its pinned block)

- OD-14 ladys-routine (17216118): passes. The hand-built floor is 9443116659001663 wei (500 bps of the gross quote
  9940122798949119). Proceeds are 9940122798949119 (24-04).
- OD-14 horse-antirug (18401608): passes (recorded). `antirugZeroFloorReverted: true` (TransferHelper:
  TRANSFER_FROM_FAILED), `rugQuote: "0"`.
- OD-14 v3-rug (25905048, 25905450, 25902449): passes with 3 items. Each has `antirugZeroFloorReverted: true` and pool
  liquidity 0.
- POSTFIX-LADYS-routine (17216118): as in POSTFIX:
  - Floor 8499270302956640 (quote 8946600318901727, net of the assumed 1000 bps tax).
  - Lands on its first attempt, proceeds 9940122798949119.
  - New fields: `attempts.signed 1` (comparisons null), `guard null`, no `fallback`.
  - `watchdog`: `gaveUp false`, `endedInsideBound true`, expected `longerThan60s false`.
- POSTFIX-V3-routine (17065792): as in POSTFIX. Floor 9310993558483100, proceeds equal the QuoterV2 quote. One attempt,
  no fallback.
- POSTFIX-HORSE-antirug (18401608): the private sell is not landed (the relay simulation refused
  TRANSFER_FROM_FAILED). Then:
  - `guard`: `lockHolderOp "antirug.sell"`, `reconciled false` (nothing was broadcast), `held` = the held amount.
  - `fallback`: `reached true`, `v2`, `slippagePct 15`, `quote null` (the drained pool quotes 0; 24-04 reserves after
    removal 759620118 / 1 wei), `decision "refused"`, `refusedBy "no-quote"`, `floor null`.
  - This is the D-250 change: nothing is sent and the position is held, where 24-16's code signed a 0-floor public
    sell.
  - `directNodeSend`: status 0, TRANSFER_FROM_FAILED, as before.
- POSTFIX-V3RUG-antirug (3 items): each private sell is not landed (require(false)). The guard holds the full amount.
  `fallback`: `v3`, expected `decision "refused"` (`no-quote`: QuoterV2 in a 0-liquidity pool). If a quote does come
  back, the decision is `floored` with `floorNonZero true`. Never a 0 floor either way.
- POSTFIX-TAXED-routine (26417187 x3, 25867187): as in POSTFIX. All 8 sells land on their first attempt with the
  net-of-tax floor. The chain-max-tax exit approvals land on a second attempt (AUD-TESTI-038). No fallback.
- GAPFIX-LADYS-withheld (17216118):
  - approve-at-buy lands on a second attempt (AUD-TESTI-038: its first bytes equal an earlier LADYS approval's).
  - `first-attempt-withheld`:
    - `privateSell.landed true`, `attemptsSigned 2`.
    - `attempts`: `sameExceptDeadline true`, `deadlinesRise true`, `sameNonce true`, `tipsRise true`.
    - `each[0]`: withheld true, forwarded false. `each[1]`: withheld false, forwarded true.
    - Floor 8499270302956640.
    - `accounting.decoderMatchesBalanceChange true`, `proceedsAtLeastFloor true`.
    - `watchdog.endedInsideBound true`.
  - `every-attempt-withheld`:
    - `landed false`, `attemptsSigned 2`, both withheld, `missed {cause "budget", attempts 2}`.
    - `guard`: `lockHolderOp "exit.sell"`, `reconciled true`, `reconOutcome "not-landed"`, `held` 29225606718314671451453665298.
    - `fallback`: `reached true`, `v2`, `slippagePct 5`, `quote` 8946600318901727 (net of the assumed 1000 bps),
      `decision "floored"`, `floor` 8499270302956640, `floorNonZero true`.
    - No `directNodeSend`.
    - `watchdog`: `longerThan60s true`, `endedInsideBound true`, `gaveUp false`.
- POSTFIX-APPROVAL (17216118): as in POSTFIX (second attempt, AUD-TESTI-038).
Run 1 and run 2 should have the same blocks and byte-identical results once each row's hashes are moved to
`txHashes` (D-100). Block numbers stay the same because no interval mining is used (D-483).

## What half B (the continuation, after "fork done") needs

1. Read both reports only after both print `clean`. Check that both runs have the same 10 tests and case ids.
2. `scripts/fork-results-extract.ts --report gapfix-run1.json --report gapfix-run2.json --out
   .planning/phases/24-capital-safety-fixes/24-FORK-GAPFIX.json`. Then apply D-100's hash move into `txHashes` and
   write the `comparison` note, the `runs` shas and the `premises` rows in 24-FORK-POSTFIX.json's shape.
3. Premise rows:
   - The V2 and V3 fallback refusals in the drained pools (D-250; no 0 floor in any `fallback`).
   - Attempt 2 rebuilt (AUD-EXIT-035).
   - The guard inside the lock (AUD-EXIT-034).
   - The watchdog bound (AUD-EXIT-032).
   - Unchanged LADYS, V3, taxed and approval results versus POSTFIX.
4. Task 7's verify: `node -e` on `r.results`. Commit the record as docs(24-27). Then the 24-27 SUMMARY.
5. A case that fails before its recorded outcome (a node refusal at buy, approve or removal-replay) is a test defect.
   An anti-rug sell reverting in the drained pool is the D-59 answer.

Not exercised on the fork (record in the SUMMARY):
- AUD-TX-039's bloXroute cancel: BSC only, and the replay is ETH.
- AUD-EXIT-047's alert text: the alert channel, not calldata or accounting. The realpath AUD-EXIT-047 test covers it.
- The fallback's actual public send: the fork replay reaches the floor decision, not the send (D-482).

## Decisions and deviations

- D-482: the replay takes the public fallback's floor decision from its exported production pieces instead of driving
  executeFullSell.
  - The fallback functions are not exported, and src/ is outside this slice.
  - executeFullSell would arm the position's poll timer, monitor and alerts on a fork node that later cases re-pin.
  - The "nothing sent, position held" outcome is proven on the real path by AUD-EXIT-030/031.
  - The fallback's position gets the case's sellTaxBps, which the live exit state would carry.
- D-483: later private attempts are driven by the capture relay withholding transactions (new `withholdNext`), the
  way a relay acts when no builder includes a bundle. There is no interval mining: head waits end at their bounds, so
  chain state, blocks and fees stay the same across the two runs.
- D-484: GAPFIX-LADYS-withheld approves at buy before its snapshot, so neither exit signs an approval. With
  AUD-TESTI-038's dedupe, an identical approval in both variants would land only on a second attempt.
- D-485: no wall-clock value (deadline, elapsed time) is recorded, only comparisons, so the runs still compare byte for
  byte after D-100.
- D-486: the OD-14 horse-antirug and v3-rug assertions now say "ran and recorded" instead of "the 0-floor anti-rug sell
  executes".
  - 24-04 recorded both as failing, and D-59 kept D-28 with the revert recorded, not handled.
  - Kept as they were, they fail every run by design and stop the `&&` before run 2.
  - The revert stays in the data.
- D-487: the new case is named GAPFIX-LADYS-withheld. The existing ids are unchanged (POSTFIX-*), so half B can diff
  each row against 24-FORK-POSTFIX.json.
- D-488: the operator line runs both files twice (AC-53, as 24-16 did). It uses ETH_FORK_RPC_URL from the shell when
  already exported, otherwise a hidden prompt.
- Deviation: test/unit/forkCaptureRelay.test.ts changed, which is outside test/fork/**. It is the offline unit of the
  new relay capability (additive, self-tested, its own commit f3dd045d).

## Rehearsed without a fork

- `tsc -p tsconfig.fork24.json --noEmit` and `tsc -p tsconfig.json --noEmit`: 0 errors.
- Unit forkCaptureRelay, forkKit and forkResultsExtract: 3 files, 57/57, 0 unhandled. forkCaptureRelay has 6 tests,
  1 of them new.
- `vitest list --filesOnly --project fork` on both files: collects both.
- Both files with no ETH_FORK_RPC_URL: exit 1, naming ETH_FORK_RPC_URL at the fork global setup (AC-52). Vitest's
  "No test files found" line is how 4.1.1 reports a throwing global setup (diagnosed in 24-16).
- `fork-results-extract.ts --self-test`: SELF-TEST PASS.
- fork-results-extract on a synthetic Vitest report holding the new record shapes (GAPFIX exits, guard, fallback,
  attempts, watchdog, and the OD-14 horse record): 4 rows written, nothing refused.
- `verify-prod-untouched.ts --self-test`: PASS 44/44.
- `verify-prod-untouched.ts --manifest <the line's manifest> -- node -e 0`: `verdict: untouched | manifest: equal`.
  The manifest sha256 is 27a71676ba06d31eb768ff778aa59dbcd361337e993902999abaf7a4555796d0, as recorded.
- `bash -n` on the line: syntax OK, one line.
- unit + integration once at the end of the slice: see Tests run.

Unrehearsed (they need the operator's fork):
- The Hardhat fork start and the pins.
- The strategy loop against the node with withheld attempts: escalation timing with no new block, and attempt 2's
  rebuild landing.
- The guard's reconcile on the node, and the fallback quotes on the real pools.
- The wrapper's `--redact-fork-url` and `--require-ledger` with a real fork worker.
- `--check-secrets` with the real URL.

## New and changed test files

- New case: GAPFIX-LADYS-withheld in test/fork/phase24/production-sell-replay.fork.test.ts.
- Changed: production-sell-replay.fork.test.ts (every exit), od14-sell-floor-replay.fork.test.ts (two assertions),
  forkCaptureRelay.ts.
- New unit case: test/unit/forkCaptureRelay.test.ts "withholdNext(n)".
- No knownBug/fixedBug conversion in this slice.

## Tests run (Node 22.16.0)

- Unit forkCaptureRelay alone, after the relay change: 1 file, 6/6.
- Unit forkCaptureRelay, forkKit and forkResultsExtract: 3 files, 57/57, 0 failed, 0 unhandled.
- unit + integration once at the end of the slice (D-260), with no other Vitest run going: 165 files, 1515/1515
  (slice 6's 1514 plus the new relay case), 0 failed, 0 unhandled. The notifier's `RAIL_NOTIFIER_REFUSED` warning
  lines are the SAFE-02 rail refusing Telegram under Vitest, as in every earlier run.
- The fork project with no URL: exit 1 at global setup (AC-52), as expected; no fork test ran.
- No fork test was run and no fork RPC was touched. No realpath file was touched, so no realpath run. I left no
  background run going.
