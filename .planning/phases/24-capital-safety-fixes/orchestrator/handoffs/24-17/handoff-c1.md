# 24-17 hand-off c1 (second executor, context hand-off; 2026-11-20)

Plan base for the ONE flip gate: `909adf9088e9a92a93bbb6a16b8bf6765bc470fa` (unchanged). Through-wave B; end gate
`wave-gate.sh B`; proof records in `proofs/wave-C/`. No checkpoint is pending. Read `handoff.md` (the first
executor's) too: its decisions D-102..D-109, records and pitfalls still apply.

## Done by this executor (Tasks 5, 8, 9; all proven)

| sha | commit |
|-----|--------|
| e896e5f | behavior(24-17): every non-closing full-sell outcome goes through one balance-truth handler, and V3 gains a floored public fallback (Fixes: AUD-EXIT-007) |
| 528f0dd | docs(24-17): R2 proof record for AUD-EXIT-007 |
| 0392d8f | test(24-17): split AUD-EXIT-013's two claims into one test each |
| b4a9302 | behavior(24-17): resume, re-arm, anti-rug registration and dashboard sells use the position's stored DEX (Fixes: AUD-EXIT-013) |
| b472b89 | docs(24-17): R2 proof record for AUD-EXIT-013 |
| 219a430 | test(24-17): AUD-EXIT-025 RED (recorded confirmed) |
| d56adbb | behavior(24-17): completed partial-sell tiers stored by target value, schema 14 (Fixes: AUD-EXIT-025) |
| 19c2d80 | docs(24-17): R9 schema v14 (tier targets) |
| 293997b | docs(24-17): R2 proof record for AUD-EXIT-025 |

Findings fixed by the plan so far (Fixes: lines): AUD-EXIT-002, -003, -015, -005, -021 (first executor), AUD-EXIT-007,
-013, -025 (this one): 8. Proofs PROOF VALID: AUD-EXIT-007 @e896e5f, AUD-EXIT-013 @b4a9302, AUD-EXIT-025 @d56adbb (plus
the five of handoff.md). Schema: CURRENT_SCHEMA_VERSION 14; r9/schema-v14.json PASS (tiers_legacy_rows 0, held 0, run
vpu-20261120T050930-4736-6c63ab: no operator notice). Task 7 stays skipped (r9/dex-name-check.json: 0 rows lack
dex_name), so Task 8 took the alert-only path; no backfill claim.

## Remaining

1. **Task 10 AUD-EXIT-017** (confirmed): exit_attempts in schema **15** (golden `schema-v15.json`, `R9_ASSERTIONS[15]`,
   R9 report `r9/schema-v15.json`; R9_ASSERTIONS[14]'s column check must then accept columns/tables after its own, the
   way 13 was taught for 14 in d56adbb), kill points (exitKillChild.ts, exitAttemptKillPoints.test.ts KP-E1..E4,
   E2-lag, E-takeover), reconcileExitAttempts at boot, D-65's landed-sell record (handoff.md, 24-09 hand-off), the
   24-05 reorged-out outcome and the 24-12 preempted-by-antirug resolution. Foundation already in place: every exit
   private sell now passes the strategy an `onSigned` hook (`submitPrivateSell(..., onSigned)` ->
   `escalatePrivateSell(..., onSigned)`; today it only sets the attempt's `signedAny` in fullSellLocked), and every
   public fallback send calls an `onSent`/`sent()` hook (V2 `executePublicFallbackSell(..., onSent)`, V3
   `executePublicFallbackSellV3(..., onSent)`): extend these to record the attempt's hashes. Note the passthrough
   strategy takes its sign-then-broadcast path whenever onSigned is set (same bytes and RPC calls as buys).
2. **Task 11**: AUD-EXIT-020 is fixed (24-05, wave A): skip and say so. AUD-EXIT-023 (confirmed): fix.
3. **CARRY ITEM** (24-10 deviation 11; not yet assessed or registered). Facts I saw while working in the code,
   for the assessment (verify with file:line before registering): `updateTradeStatus` (src/utils/db.ts:139-140) is
   `UPDATE trades SET status = ? WHERE token = ? AND chain = ? AND status = 'pending'`, so a full sell's close
   (fullSellLocked close-pending, teardownGenuineClose) marks EVERY pending buy row of the token sold; executeFullSell
   sells `token.balanceOf(wallet)` (the whole balance) and writes ONE sell row with `buyTradeId: asTradeId(ref)` (the
   triggering trade only), so the other trade's cost share/proceeds attribution, daily-loss charge and alert need
   checking; the routine pause is keyed chain:token (pauseKey), not per trade. Reach: only a database an older build
   wrote (D-70 blocks new ones). Register with your own grade under the standing instruction if any reader is wrong;
   a selling-behavior change is the operator's decision (register, do not change).
4. ONE flip gate `check-knownbug-flips.ts --head --since 909adf9088e9a92a93bbb6a16b8bf6765bc470fa`; census (28 sites,
   16 locked, 12 unlocked, 0 unknown, floor 24 at d56adbb); both mock gates; tsc x3; register checks
   `--through-wave B`; ONE end gate `wave-gate.sh B` after the last code commit; SUMMARY; STATE/ROADMAP commit.

## Decisions taken by this executor (next free number after these: D-120)

- D-110: the routine-pause refusal now runs with the token's sell lock held (`routinePausedSkip`: balance re-read,
  dust -> teardown, armed, exit.routine.paused-skip at info, no write/count/alert), so its teardown can never race an
  in-flight exit's depth-waited close (AUD-EXIT-020). The exit's announcement alert and the fallback alert are sent
  with the attempt's first signature (case (f) requires exactly two alerts over polls that sign nothing).
- D-111: `signedAny` comes from the strategy's onSigned hook (precise: set before any send), not from "about to
  sign"; noDoubleSellReconcile's fake wallet gained the provider broadcast that path uses.
- D-112: the lock-wait outcome is recognized by `e.name === 'NonceLockError'` and the two codes only (unit mocks of
  nonceAuthority do not export the class).
- D-113: `handleNonClosingExit(..., { heldAboveDust: true })` for callers that already made the dust decision (the
  catch's fail-safe on a failed decimals read, AUD-EXIT-022, must not be re-judged).
- D-114: case (f) runs with MEV_SELL_FALLBACK_ATTEMPTS 0 and an answered allowance: private sells are signed with an
  explicit gas limit (no eth_estimateGas), so the plan's estimateGas premise holds only for the public fallback;
  budget 0 (a legal setting: straight to the fallback) reaches it with nothing signed.
- D-115: the V3 fallback is multicall(deadline, [exactInputSingle]) like the private V3 sell (a deadline bounds a
  stale public sell); its test quote fault is a read handler, not FakeNode.failNext (an unfired fault on the
  reversed side fails teardown, an unlabelled failure the proof refuses).
- D-116: the alert streak keys routine and anti-rug reasons apart (an anti-rug failure always alerts at least once).
- D-117: the stored-DEX resolver lives in a new module, src/utils/positionDex.ts (three unit/integration files mock
  exitEngine wholesale); intentDex, rebaselineAtRestart and restoreHeldAfterReorg lost their first-of-type fallbacks
  too; force-sell refuses an unresolved DEX with 409; the dashboard VALUE (positions.ts) keeps its earlier legacy
  rule (display only, 0 rows lack dex_name).
- D-118: Task 9 keeps the in-memory tier indices (relative to the current targets) and changes only persistence;
  stored targets absent from the current targets are kept; a row with a non-empty legacy list and no target list is
  treated as legacy even without the flag (fail-safe).
- D-119: AUD-TX-031's test helper `storedTiers` now reads the target list mapped onto the configured tiers (same
  indices); its fixedBug `correct`/`actual` text is unchanged. For the Wave C gate's assertion-edit review
  (equivalent).

## For the SUMMARY's Wave C gate heading (in addition to handoff.md's D-102, 98ed359, D-104, D-105, D-109)

- e896e5f changed scripts/red-proof-conversions.ts: row multiplier-not-threaded keeps its mutation on the call's new
  text; --check-manifest MANIFEST-OK; `--group reason` after the commit: 7 RED-OK, exit 0.
- D-119 (AUD-TX-031 helper).

## Records (RED runs, mutation REDs, runs)

### Task 5 (AUD-EXIT-007)
- Reversed-fix check: the 5 labelled claims fail on their labels only.
- Mutation REDs: (c) "the V3 fallback sends with amountOutMinimum 0 when its quote fails": a public sell signed;
  (d) "the no-floor outcome passes countsAsFailure true": both AUD-EXIT-001 multi-poll cases FAIL (5 no-floor polls,
  not 7: paused); (e) "the yielded partial sell calls handleNonClosingExit with countsAsFailure true": count 2, not
  1; (f1) "pre-sign catch passes countsAsFailure false": no pause engages (ten paused polls never come); (f2) "paused
  refusal re-counts": count 15, not 5; (g) "alert on every non-closing poll": 6 alerts, not 2.
- Case (b)'s fault: a QuoterV2 read handler failing every non-probe token->WETH quote once exit.private.not-landed is
  logged. AUD-TX-002's D-57 claims (incl. antirug-waits-behind-stuck-routine-fallback) ran green in the batch.
- Durations alone 1.0-2.9 s; (e), (f), (g) carry own limits with measured times.
### Task 8 (AUD-EXIT-013)
- Reversed-fix: both claims fail on their labels. Mutation "an unresolved DEX falls back to the first DEX of its
  type": missing-dex-alerts-never-guesses FAILS (no exit.dex.unresolved reported within 50 s of fake time).
### Task 9 (AUD-EXIT-025)
- See the d56adbb and 19c2d80 bodies; times alone 9.8 s / 2.1 s (own limits 60 s).
### Runs
- Realpath batches green after each fix (34/204, 50/240, 37/234 files/tests); unit+integration 165/1513.
- signingCensusGate self-test failed once only while I ran unit+integration concurrently with a realpath batch
  (its 240 s child limit; the log kept only the summary line); it passed alone and in every later full run.
  Do not run two suites at once.

## New and converted test files (for 24-20's AC-10 run)

New: (handoff.md's three). Converted by this executor: test/realpath/triage/AUD-EXIT-007.test.ts,
AUD-EXIT-013.test.ts, AUD-EXIT-025.test.ts (new). Edited setup facts: AUD-TX-031.test.ts helper,
migrations.golden.test.ts, harness.test.ts, scenarios/flashbots-v2|v3.test.ts, unit exitEngine.test.ts,
helpers fixtures, antiRugReason, noDoubleSellReconcile, exitFailedHeldResume, botWiring, controls tests.

## Pitfalls (adds to handoff.md's)

- Generating a golden fixture: pino writes migration log lines to stdout interleaved with the JSON; drop every line
  starting with `{"level":`. Run the throwaway describeSchema copy with `ts-node -T` from inside scripts/.
- Multi-line Python anchors written through the Write tool sometimes did not match; single-line anchors always did.
- The harness's background shells: any command over 180 s is moved to the background; poll the log.
