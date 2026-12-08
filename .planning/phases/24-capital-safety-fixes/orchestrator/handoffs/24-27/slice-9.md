# 24-27 slice 9 hand-off (Task 7 half B, the fork record, and the plan SUMMARY; the plan's last slice)

Executor: sequential, main working tree, Node 22.16.0. Base 2dd377f2. No code or test change. No fork test run, and
no fork RPC or network touched. I read the three gapfix2 reports and gapfix-run1.json only after confirming that the
operator's secret check printed `clean` for the gapfix2 reports and that slice 8 had checked gapfix-run1.json.

## Commits (2dd377f2..)

- 483cc30b docs(24-27): the fork replay record 24-FORK-GAPFIX.json
- this commit, docs(24-27): the plan SUMMARY (24-27-SUMMARY.md) and this hand-off

## Findings fixed

None in this slice. The plan's 20 were fixed by slices 1-8 (see 24-27-SUMMARY.md). Triage after the record:
`RESULT PASS stage=triage fail=0 pending=0 warn=0`. I did not run `check.ts --stage phase24`.

## How the record was made

1. `scripts/fork-results-extract.ts --report gapfix2-run1.json --report gapfix2-run2.json --out <scratch>`: it
   wrote 34 rows (17 per run), and nothing was refused.
2. D-100's hash move, using 24-FORK-POSTFIX.json's rule. Every `hash`, `txHash` or `lastSignedHash` key holding a
   32-byte hex value moves into the row's `txHashes`. I did this with a scratch script outside the repo.
3. Comparison of run 0 and run 1:
   - All 17 items are byte-identical (id, forkBlock, result, detail, test).
   - There are 77 hash fields per run. The 32 approval hashes are equal in both runs. The 45 swap hashes differ,
     because the swap deadline comes from the wall clock.
4. Every `fallback` in both runs:
   - HORSE (V2) and the three V3 rugs: `decision refused`, `refusedBy no-quote`, `floor null`.
   - GAPFIX every-attempt-withheld (V2): `floored`, 8499270302956640, `floorNonZero true`.
   - No 0 floor.
5. Each routine floor, quote, signed amountOutMin, receipt block and decoder amountOut is equal to
   24-FORK-POSTFIX.json run 0, case by case (14 exits).
   - The watchdog field shows `gaveUp false` and `endedInsideBound true` on every exit.
   - Only the two GAPFIX exits have `longerThan60s true`.
6. The record keeps POSTFIX's runs, comparison, results and premises, and adds note, runsNote, operatorVerdict,
   history and notExercised. `scanForSecrets` from the extractor returns `[]` on it. Task 7's verify exits 0.

Full sha256 values of the two reports that are not in `runs`:
- gapfix2-quick.json: 219fdbd041562edc656bf2aed66e9084e19b97bafc22a2c939175da4daf6bb17
- gapfix-run1.json (the failed run): ceb58a2e10853dff307ee752d3bca21047fd434803ec24d5a6b3b52f754e55ac
- runs[0] gapfix2-run1.json: 974fbc3f8275471dc0fa1efc2f255e4baa8d57be734027f407879cd07847968f
- runs[1] gapfix2-run2.json: 3bcb4cdb90fe7719a15903c7f2032394dfc06059b423fe28cef0e7cd9cf838b0

Results matched every expectation in slices 7 and 8:
- POSTFIX-APPROVAL, GAPFIX approve-at-buy and every TAXED chain-max-tax exit approval landed on their first
  attempt at 21 / 1 gwei.
- GAPFIX first-attempt-withheld landed attempt 2. sameExceptDeadline, deadlinesRise, sameNonce and tipsRise are
  all true.
- every-attempt-withheld gave `missed {budget, 2}`. Its guard was `exit.sell`, reconciled, not-landed, with the
  full amount held.
- The HORSE and V3 rug guards were `antirug.sell` with `reconciled false`.

## What the next step needs

- The plan is complete. The orchestrator runs `check.ts --stage phase24`. Plan 24-29 updates STATE.md and the
  ROADMAP (D-120), so this slice left them alone.
- 24-FORK-POSTFIX.json is unchanged. GAPFIX's `note` says it is superseded.

## Decisions and deviations

- D-495: GAPFIX's rows come only from the AC-53 pair (gapfix2-run1, gapfix2-run2). The quick check is named in
  `runsNote` and is not used as a row source.
- D-496: the record keeps POSTFIX's four keys and adds note, runsNote, operatorVerdict, history (the failed run 1
  and its cause) and notExercised.
- D-497: the record gives the quick and failed reports' sha256 as 16-character prefixes, with the full values
  here. The extractor's secret rule refuses any hex run of 32 or more characters outside `runs[].report_sha256`.
- D-498: the D-100 hash move used POSTFIX's rule, and I checked the record with the extractor's own
  `scanForSecrets` (0 refusals).
- Observation, not a finding: `scanForSecrets` on the unchanged 24-FORK-POSTFIX.json flags 4 of its
  hand-written premise strings. The match is the router function name
  swapExactTokensForETHSupportingFeeOnTransferTokens, which is longer than 32 letters, not a secret. GAPFIX avoids
  the name.
- The pasted verdict line is run 2's. The quick check's and run 1's untouched verdicts are inferred from the `&&`
  chain: verify-prod-untouched exits 1 on a touched, manifest or ledger failure (line 866). The record says so.
- Deviation: none. The pin guard ran from a file holding the card's block verbatim (lines 60-118) before each
  write and commit.

## New and converted test files

None in this slice.

## Tests run (Node 22.16.0)

- No tests were run, because the slice changed no code or tests.
- fork-results-extract on the two reports: 34 rows, exit 0.
- `scanForSecrets` on the record: [].
- Task 7's verify: exit 0.
- `check.ts --stage triage`: RESULT PASS.
- No background run of mine is left running.
