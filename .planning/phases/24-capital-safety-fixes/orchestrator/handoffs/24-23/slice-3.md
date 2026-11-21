# 24-23 slice 3 hand-off (Task 5, the plan's last slice)

## Result

- Task 5: AUD-DB-032 (WR-33), AUD-DB-029 (WR-30), AUD-ROOT-012 (WR-35) and AUD-DB-036 (IN-28) fixed. G5 is closed: all 13 findings of 24-23 are fixed (12 planned plus AUD-DB-040).
- Each finding: a RED commit with its `set-triage --outcome confirmed` record, a behavior commit with the fix and the fixedBug conversion, then a docs commit with `set-triage --outcome fixed`. Triage printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage.
- Acceptance: `grep -c "Sums raw native amounts across chains" .env.example` prints 0.
- `check.ts --stage phase24`: `RESULT FAIL stage=phase24 through=D fail=91 pending=0 warn=0`, exactly the expected count (103 at 24-22 end, +1 AUD-DB-040 registered, -13 fixed here); none of the 91 rows is a 24-23 finding.
- The plan SUMMARY is written: .planning/phases/24-capital-safety-fixes/24-23-SUMMARY.md.

## Commits

- f6e3e048 test(24-23): AUD-DB-032 RED, a pending position with an unknown token total reads as zero exposure
- ee9ff1c8 test(24-23): AUD-DB-029 RED, an LP-removal threshold of 100 is accepted
- 56792513 test(24-23): AUD-ROOT-012 RED, the exposure-cap note says ETH and BNB are summed
- 403924b5 test(24-23): AUD-DB-036 RED, the bare private-key hex and an explorer API key are not masked
- 44b404d6 behavior(24-23): a pending position whose sold share cannot be computed keeps its whole cost deployed (Fixes: AUD-DB-032)
- d13cdf19 docs(24-23): AUD-DB-032 triage fixed (fix 44b404d6)
- 17f6da03 behavior(24-23): an anti-rug LP-removal threshold above 99 is refused, so signal 1 can always fire (Fixes: AUD-DB-029)
- fc17480c docs(24-23): AUD-DB-029 triage fixed (fix 17f6da03)
- 8724c1c5 behavior(24-23): the exposure-cap note says the cap is compared per native currency (Fixes: AUD-ROOT-012)
- 1cd61479 docs(24-23): AUD-ROOT-012 triage fixed (fix 8724c1c5)
- fca93dab behavior(24-23): every secret-named key is masked in text, and a long hex key in its 0x and bare forms (Fixes: AUD-DB-036)
- 427b45d5 docs(24-23): AUD-DB-036 triage fixed (fix fca93dab)
- (this file and the SUMMARY) docs(24-23)

## Findings fixed

- **AUD-DB-032 (WR-33), fix 44b404d6.** `openPositionExposures` (src/riskManager.ts) subtracts nothing when the position's token total is null or 0, or any linked sell-side row's sold units are null: the whole buy cost stays deployed for the exposure cap, the per-currency count and the per-chain MAX_CAPITAL cap. `positionCostShares` and the daily loss are unchanged.
- **AUD-DB-029 (WR-30), fix 17f6da03.** `ANTIRUG_LP_REMOVAL_PCT` max 99 (was 100), with the reason in the comment. .env.example's four `<CHAIN>_ANTIRUG_LP_REMOVAL_PCT` lines say "above 0 and at most 99". The env matrix's four LP-removal case files were re-recorded (`npm run recordings:update`, filter `-t ANTIRUG_LP_REMOVAL_PCT`): only the refusal messages' range text changed, "0 to 100" to "0 to 99".
- **AUD-ROOT-012 (WR-35), fix 8724c1c5.** The .env.example MAX_TOTAL_EXPOSURE note now reads "compared per native currency: ETH chains (eth, base, arb) share one total, BNB (bsc) has its own; each total must stay at or under this value." The spec description (envNumber.ts) and config.ts:60 say the same. Text only.
- **AUD-DB-036 (IN-28), fix fca93dab.** `knownSecretValues` (src/utils/redact.ts) registers every key `isSecretEnvName` names. A key that is secret only by its name needs a value of at least the new exported `MIN_SECRET_VALUE_LENGTH` (8), and so does each URL part of it. A value of 32 or more hex digits registers both its 0x and bare forms, each percent-encoded and decoded as before. SECRET_KEYS and the RPC/WS URL keys register at any length, as before.

## Tests run

- Each new triage file alone: RED (the knownBug value was observed), after the fix ("now behaves correctly"), after conversion (green).
- Task 5 verify set (the four files): 4 files, 4 tests, 0 failed, 0 unhandled, exit 0; then triage RESULT PASS.
- Also run once (D-311): AUD-DB-013, -014, -002 after the WR-33 fix (3 files, 11 tests, 0 failed); unit envExampleSpecs, chainRegistry/antiRugConfig, envNumber after WR-30 (3 files, 82 tests); unit redact and envNumber after IN-28 (55 tests); realpath AUD-DB-005, -009, -010 and secretRedaction with AUD-DB-036 (5 files, 10 tests). All green, 0 unhandled.
- unit+integration, once at the end: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. Rail countsByKind identical to slices 1-2 (net-deny 16, db-tripwire 21, data-access-blocked 24, ...).
- tsc `--noEmit` (tsconfig.json and tsconfig.bot.json): exit 0.
- check-realpath-mocks: 0 violations (246 files), run before the RED commits and at the end.
- check-commit-taxonomy: RESULT PASS (879 judged, 0 violations).

## New and converted test files

- New, converted to fixedBug in each fix commit:
  - test/realpath/triage/AUD-DB-032.test.ts (a scenario database, the real insertTrade, the risk manager's exposureWeiByChain)
  - test/realpath/triage/AUD-DB-029.test.ts
  - test/realpath/triage/AUD-ROOT-012.test.ts (reads .env.example with fs)
  - test/realpath/triage/AUD-DB-036.test.ts (test sentinels only)
- Re-recorded: test/realpath/recordings/env/{ETH,BSC,BASE,ARB}_ANTIRUG_LP_REMOVAL_PCT.json (in the AUD-DB-029 fix commit).

## What the next slice needs

- 24-23 is complete. G5 is closed; IN-31 carries to Phase 29 (plan's table).
- Operator safety: the live `npm run db:upgrade` has every 24-23 fix it waited for (WR-32, IN-26, IN-27, WR-31) but still waits for 24-28's IN-39 schema step. No executor runs it.
- User Setup: settings outside the new bounds now refuse the boot, and `npm run preflight` names them. 24-23 added `<CHAIN>_ANTIRUG_LP_REMOVAL_PCT` at most 99 to slice 2's list (see the SUMMARY's User Setup).
- Redaction now masks more: any secret-named key with a value of 8 or more characters (DASHBOARD_URL included, since `isSecretEnvName` counts every `*_URL` key). A message that quotes such a value shows `***`.

## Decisions and deviations

- D-311: beyond each finding's own file, I ran the neighbouring tests a change could break once each (listed under Tests run): the WR-33 change is on the money path (exposure caps), WR-30 changes a recorded message, IN-28 changes what every operator-path message masks. No full realpath run.
- D-312: AUD-DB-032's claim measures two positions: the reviewer's (NULL total) and a known total with a partial of unknown sold units, the second unknown the task's fix names. Rows are written with the real insertTrade; the total is set with one UPDATE, as the exit_state seed sets it.
- D-313: AUD-DB-029 is fixed by `max: 99` (the reviewer's first option), not by changing the detector to `>=`, so the detector and its tests are untouched and the cap matches the exit percentages.
- D-314: the four env-matrix recordings changed with the AUD-DB-029 fix and are committed in its behavior commit (Fixes: AUD-DB-029), as a re-record must be (D-18).
- D-315: for a name-only secret key, MIN_SECRET_VALUE_LENGTH also applies to each URL part, not only the whole value, so a short path word of a non-secret URL (DASHBOARD_URL) does not mask that word everywhere. Listed keys keep the old 4-character part rule.
- D-316: a set-triage note naming ".env.example" was refused by the secret-read hook (it reads the text as a path); the note was reworded ("the shipped env example note"). No file was read.
- D-317: as in slices 1-2, the root-pin guard ran as a scratchpad script extracted byte for byte from the card, with `echo PIN OK` appended; every run (before the first edit and before every commit) printed PIN OK.
- No new S0/S1 finding. No rail or harness file changed, no finding registered.
