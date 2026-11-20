# 24-17 hand-off (first executor, context hand-off; 2026-11-20)

Plan base (for the ONE flip gate at the end): `909adf9088e9a92a93bbb6a16b8bf6765bc470fa`.
HEAD at hand-off: the commit that adds this file (after `a9a1c6a`). Through-wave B; end gate `wave-gate.sh B`;
proof records in `proofs/wave-C/`. No checkpoint is pending (Task 7 is skipped: 0 rows lack dex_name).

## Done (Tasks 1, 2, 3, 4, 6; Task 7 skipped)

| sha | commit |
|-----|--------|
| 7618dba | refactor(24-17): schema version 13 rebuilds exit_state (nullable entry_price/high_water_mark, probe_amount_raw, token_decimals, sell_tax_bps) |
| b35c834 | docs(24-17): R9 schema v13 (exit_state rebuild) |
| 65ccf39 | behavior(24-17): re-record the 19 golden masters whose exit_state rows now carry the schema version 13 columns |
| a764999 | behavior(24-17): failed first quote arms the monitor unbaselined (Fixes: AUD-EXIT-002) |
| 98ed359 | chore(24-17): revert-proof selects the whole file for a fixedBug call in a helper outside any test (it crashed) |
| 96c3d6a | docs(24-17): R2 proof record for AUD-EXIT-002 |
| 3f60c08 | test(24-17): split AUD-EXIT-015's two claims into one test each |
| 1459f27 | behavior(24-17): exit price per whole token, stored decimals-aware probe (Fixes: AUD-EXIT-003, AUD-EXIT-015) |
| a7623c1 | behavior(24-17): resume/re-arm use stored probe, decimals, sell tax; legacy row re-baselined (Fixes: AUD-EXIT-015) |
| d6baf87 | behavior(24-17): AUD-EXIT-015 setup reads the probe from the monitor's quotes (test-only; Fixes: AUD-EXIT-015) |
| 8503705 | docs(24-17): R2 proof record for AUD-EXIT-003 |
| 23a4a90 | docs(24-17): R2 proof record for AUD-EXIT-015 |
| 1aad8f7 | behavior(24-17): one exit poll cycle at a time, quote bounded by RPC_TIMEOUT_MS (Fixes: AUD-EXIT-005) |
| 30eaaba | docs(24-17): R2 proof record for AUD-EXIT-005 |
| 2e05c51 | test(24-17): harness holdAlerts, a notifier that never answers (additive capability) |
| 9aceb57 | test(24-17): AUD-EXIT-021 RED (recorded confirmed) |
| bb448bf | behavior(24-17): no exit waits on an alert; watchdogs never await; Telegram requests time out (Fixes: AUD-EXIT-021) |
| 35a4b9d | docs(24-17): R2 proof record for AUD-EXIT-021 |
| a9a1c6a | docs(24-17): D-37 dex_name check on a real-DB copy (missing_dex_name 0, held 0) |

Findings fixed (Fixes: lines): AUD-EXIT-002, AUD-EXIT-003, AUD-EXIT-015, AUD-EXIT-005, AUD-EXIT-021 (5).
Proof records, all PROOF VALID: AUD-EXIT-002 @a764999, AUD-EXIT-003 @1459f27, AUD-EXIT-015 @d6baf87,
AUD-EXIT-005 @1aad8f7, AUD-EXIT-021 @bb448bf (each committed in its own docs commit, D-61).
R9: `r9/schema-v13.json` PASS (exit_state_probe rows 0); `r9/dex-name-check.json` PASS, missing_dex_name 0 / held 0.

## Remaining (Tasks 5, 8, 9, 10, 11; the carry item; flip gate; end gate; SUMMARY; STATE/ROADMAP)

- Task 5 AUD-EXIT-007 (handleNonClosingExit, V3 public fallback, cases a..g): not started.
- Task 8 AUD-EXIT-013: alert-only path (D-37; Task 7 skipped, record "0 rows lack dex_name" in the SUMMARY).
  Split the two-claim test first (`test(24-17)`), as was done for AUD-EXIT-015 (3f60c08).
- Task 9 AUD-EXIT-025: RED test first; the next schema step is **14** (tier targets), golden `schema-v14.json`
  (generate it the way schema-v13.json was: a throwaway copy of describeSchema run under ts-node from inside
  `scripts/`, see "Pitfalls"), `R9_ASSERTIONS[14]`, R9 report, the operator notice only if `tiers_legacy_rows` > 0
  (the real copy holds 0 exit_state rows, so 0 is expected).
- Task 10 AUD-EXIT-017 (confirmed; triage outcome `confirmed`): exit_attempts (schema 15 if 14 is used by Task 9),
  kill points, reconcileExitAttempts, D-65's landed-sell record (see the 24-09 hand-off relayed in the plan notes).
- Task 11: AUD-EXIT-020 is already `fixed` (24-05 contingency, wave A): skip it and say so. AUD-EXIT-023 is
  `confirmed`: fix it. Then the end-of-plan proofs (each finding's own record, once; 002/003/015/005/021 are done).
- CARRY ITEM (24-10 deviation 11, two open trades of one token): not yet assessed; see the plan notes for the
  questions (proceeds attribution via buy_trade_id/positionCostShares, daily-loss charge, alert, one trade's
  stop-loss selling the other's tokens). Reach today: only a database an older build wrote (D-70).
- Then: the ONE flip gate `check-knownbug-flips.ts --head --since 909adf9088e9a92a93bbb6a16b8bf6765bc470fa`,
  the census, both mock gates, tsc x3, register checks `--through-wave B`, the end gate `wave-gate.sh B`, SUMMARY,
  STATE/ROADMAP commit.

## Decisions taken so far (next free number D-102; record them in the SUMMARY's Decisions)

- D-102: the schema-13 refactor (7618dba) changed 19 golden masters (they record whole exit_state rows, so the
  three new NULL columns appear); a refactor may not change a recording and no rewrite is allowed, so they were
  re-recorded in their own `behavior(24-17)` commit 65ccf39 directly after, each changed line checked to be only
  the three NULL keys. 7618dba and b35c834 therefore have those 19 scenario tests red (nothing else).
- D-103: `scripts/revert-proof.ts` crashed on a fixedBug call in a helper outside any it() (AUD-EXIT-002's
  shared helper); claimsAt now selects the whole file for such a call (the scanner's contract for an unknown
  title), chore 98ed359 with a self-test case (47/47).
- D-104: AUD-EXIT-003 claim probe-is-eth-buy-wei-as-token-amount: "fits the position" lower bound moved from
  1 percent to one-thousandth of the position, because D-30 rules the probe at one-thousandth of the held
  balance; `correct` unchanged; still refuses the WR-16 wrong fix.
- D-105: AUD-EXIT-015 has three consecutive fix commits (1459f27, a7623c1, d6baf87); the third is test-only and
  carries `Fixes:` because the proof runs the tests as committed at the LAST fix commit and the setup at a7623c1
  read the stored probe (NULL with the fix reversed: TypeError, PROOF FAIL, nothing recorded).
- D-106: the probe's decimals have their own cache (readProbeDecimals), separate from the dust check's
  (readPositionDecimals, 24-09), so the dust check's read and fail-safe are unchanged (AUD-EXIT-022 pins it).
- D-107: exitPricing.test.ts covers 0- and 255-decimal positions although the snipe safety bank refuses
  decimals outside 6..18 (src/utils/tokenSafety.ts): decimals() answers 18 to the snipe and the case's value
  from the moment the buy is mined (what the monitor reads at arming). Such positions can only come from
  another path (a deliberate buy with an override, an older build).
- D-108: a pre-schema-13 exit_state row (no stored probe) keeps its completed partial tiers when re-baselined;
  only entry, high-water mark, trailing activation and volatility samples are cleared.
- D-109: AUD-EXIT-021 needed a hung Telegram endpoint: the additive harness capability holdAlerts (2e05c51,
  own commit, self-tested, 24-FIX-PROTOCOL.md section 4).

## Records for the SUMMARY (RED runs, mutation REDs, inventory)

- exitPricing.test.ts RED against the pre-fix src (src diff of 1459f27 reversed in the working tree, then
  re-applied): 10 failed / 1 passed (the dashboard-value case passes on both sides, as it must). Failures:
  the four decimals cases (no stored probe), the 25 percent drop (no trigger: the old saturated probe read a
  smaller drop), the threshold case (old entry 4e19 vs 4000), the 0 baseline (stored 0, not NULL), the
  non-finite baseline (stored 1e70, not NULL), the null-probe urgency case (no urgency trigger), the
  both-unusable case (no no-floor log).
- sell-tax-survives-resume, named mutation "resume ignores the stored sell_tax_bps": FAIL, amountOutMin
  5015442385906666 instead of 5293674667447828 (the floor assumed ETH_MAX_SELL_TAX_BPS).
- Price API inventory: `queryPrice` (unchanged; total WETH wei out for the given raw amount): its only caller is
  src/api/helpers/positions.ts (dashboard value of the held token base units). `probePricePerToken` (new; WETH
  wei per whole token): startExitMonitor entry, pollExitStrategy (through boundedProbePrice), resumeExitMonitor's
  fresh-state baseline.
- 19 recordings carried SUSPECT(... AUD-EXIT-003 ...) (the plan said 18); all 19 untagged in 1459f27.

## New and converted test files (for 24-20's AC-10 run)

New: test/realpath/exitPricing.test.ts, test/realpath/triage/AUD-EXIT-021.test.ts, test/realpath/harnessAlertHold.test.ts.
Converted: test/realpath/triage/AUD-EXIT-002.test.ts, AUD-EXIT-003.test.ts, AUD-EXIT-015.test.ts, AUD-EXIT-005.test.ts.
Edited setup facts: AUD-EXIT-001.test.ts, migrations.golden.test.ts, harness.test.ts, unit exitEngine tests.

## Test runs recorded

- Full realpath before 1459f27: 140 files, 762 passed, 0 failed, 0 unhandled.
- Unit + integration after bb448bf's changes: 165 files, 1513 passed, 0 unhandled.
- Realpath batches after each fix: scenarios + AUD-EXIT-* + AUD-ANTIRUG-* + exitPricing all green.

## Pitfalls met (save the next agent time)

- The Bash tool mangles backslashes inside heredocs (`\\n` became a newline in a python heredoc): write python
  edit scripts with the Write tool into the scratchpad and run them.
- The golden masters record whole DB rows (exit_state inserts and updates): any new column or value written
  changes the 19 scenario recordings; re-record in the behavior commit and diff-check them line by line.
- revert-proof runs the finding's tests as committed at its LAST fix commit with all its fix commits' src
  reversed: every setup fact before the marker must hold on BOTH sides (do a local check first:
  `git diff <first fix>^ HEAD -- src scripts dashboard > p; git apply -R p; run; git apply p`).
- Unit tests of the poll mock ethers' Contract: they now need `decimals()` (they answer 16, so a 1e16 probe
  prices as their quote) and mocked rows with `probe_amount_raw` / `token_decimals`; db mocks need
  `rebaselineExitState`. sendCtxAlert mocks may return undefined (alertNoWait handles it).
- `git status` can show src files "M" with no diff (line-ending stat); `git checkout -- <file>` refreshes it.
- ts-node scripts must run from inside the repo (`scripts/`) to pick up its tsconfig.
