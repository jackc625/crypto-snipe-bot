---
phase: 24-capital-safety-fixes
plan: 16
subsystem: exit-engine
tags: [exit-floors, approvals, flashbots, nonce-lock, fee-on-transfer, fork-replay, hardhat]

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-04 fork premise rows (OD-14, D-28+D-34, D-34) and D-59; 24-05 nonce lock lanes and stepAside; 24-11 floorFromQuote; 24-12 fee ceilings, settleUnderLock and the D-57/D-58 takeover"
provides:
  - "Every routine private sell carries a floor from a fresh sell quote of the amount sold (V2 net of the measured or maximum sell tax); no usable quote sends nothing and retries every poll"
  - "Exact integer-bps slippage on the public fallback"
  - "Fee-on-transfer-safe V2 sells everywhere; taxed tokens refused on V3"
  - "src/utils/privateApproval.ts: approvePrivately / approvePrivatelyLocked; approve-at-buy after arming; every exit-time approval private and capped on its exit's leg (the public fallback's own approval public and capped, D-92)"
  - "Nonce-lock exit-run hold: a stepped-aside routine op resumes only after the anti-rug exit's approval AND sell, bounded by the 60 s watchdog (AUD-TX-032)"
  - "Deliberate public buy tip capped; estimate-gated reset-first approvals; requote right before the swap after an exit-time approval"
  - "test/fork/phase24/production-sell-replay.fork.test.ts and 24-FORK-POSTFIX.json: the production sell paths replayed twice on the mainnet fork, all six premise rows agree"
affects: [24-17, 24-18, 24-19, 24-20, phase-29]

actuals:
  tokens: 397587
  tasks: 9
  commits: 42
plan_head_before: 98059ff3748707d2efc347b529ac9bc706fc42d3
plan_head_after: a1a9cdc3d8b18972f2db888283535790091a409b

tech-stack:
  added: []
  patterns:
    - "Exit-run hold in the nonce lock: a priority exit's ticket keeps routine waiters out between its acquisitions until finish(), abort or the watchdog bound"
    - "Fork replay capture seam at the relay endpoint (mevConfig.relayUrl -> forkCaptureRelay), so the bot's own Flashbots strategy runs against Hardhat"

key-files:
  created:
    - src/utils/privateApproval.ts
    - test/fork/phase24/production-sell-replay.fork.test.ts
    - test/fork/phase24/forkCaptureRelay.ts
    - test/unit/forkCaptureRelay.test.ts
    - test/realpath/triage/AUD-EXIT-026.test.ts
    - test/realpath/triage/AUD-BUY-029.test.ts
    - test/realpath/triage/AUD-EXIT-024.test.ts
    - test/realpath/triage/AUD-TX-032.test.ts
    - .planning/phases/24-capital-safety-fixes/24-FORK-POSTFIX.json
    - .planning/audit/findings/AUD-TX-032.json
    - .planning/audit/findings/AUD-TESTI-038.json
    - .planning/audit/reviews/FALLBACK-APPROVAL-REVIEW-01.json
    - .planning/audit/reviews/TX032-REVIEW-01.json
    - .planning/audit/escalations/ESC-TX-02.json
  modified:
    - src/exitEngine.ts
    - src/bot.ts
    - src/utils/nonceAuthority.ts
    - src/utils/exitManager.ts
    - src/utils/envNumber.ts
    - scripts/red-proof-conversions.ts
    - .env.example
    - test/.env.test
    - test/fork/phase24/forkKit.ts
    - test/fork/phase24/forkResults.ts
    - tsconfig.fork24.json
    - .planning/phases/24-capital-safety-fixes/24-CONTEXT.md
    - .planning/audit/inputs/phase24-population.json

key-decisions:
  - "D-92 (operator, exception to D-31): the public-fallback sell's own approval is public and fee-capped; every other approval private"
  - "D-93 (operator): AUD-TX-032 joins Phase 24 (wave C, OD-45, D-03) and is fixed in the nonce lock before approve-at-buy"
  - "D-90/D-91: AUD-EXIT-026 claim at the anti-rug fallback's 12.4 %; computePublicMinOut delegates to floorFromQuote but keeps a 0 floor for a 0 quote (D-59)"
  - "D-94: the run hold covers every release of an unfinished priority exit run; D-95: approve-at-buy estimates the direct approval and resets first only if it fails"
  - "D-96..D-99: relay-endpoint capture seam; 10 gwei fork base fee; the operator line's safety parts; explicit test-side send fees"
  - "D-100: transaction hashes moved out of the replay's compared results (wall-clock swap deadline); D-101: AUD-TESTI-038 registered for Phase 29, not fixed here"

patterns-established:
  - "A routine exit with no usable sell quote is a non-signing outcome: never counted, never paused, one alert at the first poll and one at EXIT_NULL_QUOTE_ALERT_COUNT"
  - "Fork replay records compare across runs by result; identifiers of signed bytes live in txHashes"

requirements-completed: [CAP-03, CAP-15]

coverage:
  - id: D1
    description: "Routine private sells floored from a fresh sell quote (AUD-EXIT-001), exact bps fallback slippage (AUD-EXIT-026), fee-on-transfer-safe V2 sells and no taxed V3 buys (AUD-EXIT-006)"
    requirement: CAP-03
    verification:
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-C/AUD-EXIT-001.json, AUD-EXIT-026.json, AUD-EXIT-006.json (PROOF VALID each)"
        status: pass
      - kind: integration
        ref: "bash gate/wave-gate.sh B at 687485a (GATE_FAIL=0, 304 files, 2260/2260)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Private, capped approvals with approve-at-buy after arming (AUD-EXIT-004), the exit-run hold (AUD-TX-032), the capped deliberate public buy (AUD-BUY-029), reset-first approvals (AUD-EXIT-024), requote after approval (AUD-EXIT-011)"
    requirement: CAP-15
    verification:
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-C/AUD-EXIT-004.json, AUD-TX-032.json, AUD-BUY-029.json, AUD-EXIT-024.json, AUD-EXIT-011.json (PROOF VALID each)"
        status: pass
      - kind: integration
        ref: "bash gate/wave-gate.sh B at 687485a (GATE_FAIL=0, census 25 sites, 13 locked, 12 unlocked in scripts/, 0 unknown)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The production sell paths replayed twice on the mainnet fork at the pinned LADYS, PEPE V3, HORSE, three V3 rug and four taxed-token blocks, every premise row agreeing (24-FORK-POSTFIX.json)"
    verification:
      - kind: manual_procedural
        ref: "operator Task 8 runs (both 6/6, verdict untouched, manifest equal, ledger ok); 24-20 Task 3's mechanical check on 24-FORK-POSTFIX.json exit 0"
        status: pass
    human_judgment: true
    rationale: "The fork replay needs the operator's archive RPC URL and was run by the operator; the agent read and compared the reports. The Wave C gate (24-20) re-checks the record mechanically."

duration: 20h13m (wall, six agents, two operator fork runs and two operator rulings)
completed: 2026-11-20
status: complete
---

# Phase 24 Plan 16: Exit sells (floors and approvals) and the post-fix production-sell fork replay Summary

**Every routine private sell now carries a fresh-quote floor (net of sell tax on V2), every V2 sell is fee-on-transfer-safe, every approval is private and fee-capped (approve-at-buy after arming), and an anti-rug exit keeps the wallet across its approval and sell; 8 findings fixed and proven, and the bot's real sell code was replayed twice on the mainnet fork with every premise row agreeing.**

## Performance

- **Duration:** 20h13m wall (2026-11-19 05:10 UTC first commit to 2026-11-20 01:23 UTC), six executor agents, including two operator fork runs and the waits for operator rulings D-92 and D-93
- **Started:** 2026-11-19T05:10:32Z (f7af77c)
- **Completed:** 2026-11-20T01:23:44Z
- **Tasks:** 9 of 9 (Task 8 is the operator's checkpoint, run twice)
- **Files modified:** 113 (19 of them golden-master recordings), plus this SUMMARY
- **Agents:** first (Tasks 1-3, Task 4 RED), second (D-92 record, AUD-TX-032 found and stopped), third (D-93, AUD-TX-032 fix, Tasks 4-6, flip gate), fourth (Task 7, end gate, Task 8 checkpoint), fifth (run 1 diagnosis, repair 687485a, end gate again, Task 8 again), sixth (this one: Task 9, SUMMARY, STATE/ROADMAP)

## Accomplishments

- AUD-EXIT-001 (S1, D-28, OD-14): routine private sells (trailing, stop-loss, urgency, partial; V2 and V3) take `sellQuoteForFloor` for the amount sold and `floorFromQuote` with the reason's slippage; V2 quotes are net of the position's measured sell tax or the chain maximum (`exit.sell-tax.assumed-max`); only the anti-rug reason (or an upgraded exit) signs 0. With no usable sell quote nothing is sent, the exit is not counted and is retried every poll, with one alert at the first poll and one at `EXIT_NULL_QUOTE_ALERT_COUNT` (new key, default 6).
- AUD-EXIT-026 (S4, D-09): the public fallback applies its slippage in exact integer basis points.
- AUD-EXIT-006 (S2, D-34): every V2 sell encodes `swapExactTokensForETHSupportingFeeOnTransferTokens`; a V3 buy refuses a taxed token (`buy.skip.v3-taxed-token`).
- AUD-TX-032 (S1, registered mid-plan, D-93): the nonce lock's exit-run hold keeps a stepped-aside routine op (a routine sell escalation or approve-at-buy) out until the anti-rug exit finished both its approval check and its sell, bounded by the exit's 60 s watchdog.
- AUD-EXIT-004 (S2, D-31, AC-41): new `src/utils/privateApproval.ts`; approve-at-buy starts after the exit monitor and anti-rug are armed, is not awaited, goes private through `approvePrivately` (routine lane, steps aside), and records no failure when taken over (D-57/D-58); every exit-time approval signs through `approvePrivatelyLocked` inside its wrap's single acquisition on `exitLegForReason`'s leg; the public fallback's own approval is public and capped (D-92).
- AUD-BUY-029 (S2, D-17): the deliberate public buy's tip is capped at the buy leg's tip ceiling.
- AUD-EXIT-024 (S3, D-31): reset-to-0-first only when the token needs it (direct approval estimated first), at exit time, at approve-at-buy and at the fallback.
- AUD-EXIT-011 (S2, D-32): after an exit-time approval the floor's quote is taken again right before the swap (fallback, private full and partial).
- Post-fix fork replay (L379/L380): the operator ran the production sell paths twice at pinned mainnet blocks; both runs 6/6, every case the same block and result; every premise row agrees (table below).

## Task Commits

| Task | Commits |
|------|---------|
| 1 AUD-EXIT-001 | f7af77c (test, RED), 881fb95 (behavior, `Fixes: AUD-EXIT-001`), c579254 (proof) |
| 2 AUD-EXIT-026 | b1f0cdf (test, RED), a5524de (docs, confirmed), 2f2aa57 (behavior, `Fixes: AUD-EXIT-026`), 7e5126a (proof) |
| 3 AUD-EXIT-006 | 240cd13 (behavior, `Fixes: AUD-EXIT-006`), d3327de (proof) |
| 4 AUD-EXIT-004 (+ AUD-TX-032) | a115c03 (test, RED), f99760b (docs, D-92), be9ea85 (docs, TESTI re-audit row), b4b816d (test, AUD-TX-032 RED and registration), db271b2 (docs, D-93), 6aa4148 (behavior, `Fixes: AUD-TX-032`), a9467e6 (proof), 79f18ff (docs, AUD-TESTI-035 evidence), fbd5225 (behavior, `Fixes: AUD-EXIT-004`), c7aed8a (proof) |
| 5 AUD-BUY-029, AUD-EXIT-024 | f6432af (test, RED both), 65330b7 (behavior, `Fixes: AUD-BUY-029`), aeb5445 (proof), 07fc0a8 (test, recordingsGuard repair), 52132eb (behavior, `Fixes: AUD-EXIT-024`), 2c06ac2 (proof) |
| 6 AUD-EXIT-011 | 9b1de1c (behavior, `Fixes: AUD-EXIT-011`), 3359d57 (proof) |
| 7 fork replay | 0b25e70 (refactor, exports only), 1bbeba8 (test, replay, relay, offline unit) |
| 8 operator replay | run 1 (19:00 local): 4/6, a test defect; repaired in 687485a (test); run 2 pair (19:49 local): both 6/6 |
| 9 record and premises | 191c3b0 (docs, AUD-TESTI-038), a1a9cdc (docs, 24-FORK-POSTFIX.json) |

Hand-offs (docs): 60a9a00, 20c9864, bded3bb, 74aea9c, d501c10. Orchestrator briefs (docs, not this plan's executors): 646a52c, 53142e2, c621e9a, ec24dba, 77c36c7. 42 commits in 98059ff..a1a9cdc, none pushed.

**Findings fixed (from the `Fixes:` lines): 8** - AUD-EXIT-001, AUD-EXIT-026, AUD-EXIT-006, AUD-TX-032, AUD-EXIT-004, AUD-BUY-029, AUD-EXIT-024, AUD-EXIT-011. Each has an author R2 record in `proofs/wave-C/<ID>.json`, validated `PROOF VALID` (provedAt 881fb95, 2f2aa57, 240cd13, 6aa4148, fbd5225, 65330b7, 52132eb, 9b1de1c). No `Fix-code-in:` or `Pinned-by:` trailers in this plan.

## Gates

- **End gate** (`wave-gate.sh B`, D-61 (e)), at HEAD 687485a (the last code commit): outdir `C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/gate-24-16-c4/` (GATE-RESULT.json there, scratch; 24-20 commits wave C's record). `GATE_FAIL=0`; 304 files (unit 129, integration 36, realpath 139); 2260/2260 tests (unit 1231, integration 282, realpath 747), 0 failed, 0 skipped, 0 unhandled errors; verdict `pass` / wrapper `untouched`; manifest `equal`; ledger `ok`, run `vpu-20261120T001246-14136-59319d`, summary sha256 d5a76080bb04b5064ba17fac84f1899a988e95e87307ef5d54feaae463759c9a; nonLoopbackAllowed 0, telegramAllowed 0; suite report sha256 65be16202f842fa41933bb5ca7ebaa7a796dd624265b1b010064aab3dee0b4bd; recordings compared ok; both mock gates ok; red-proof manifest ok; commit taxonomy ok; check.ts triage PASS fail 0 pending 0; phase24 --through-wave B PASS fail 0 pending 26; src/scripts/dashboard clean. It supersedes the fourth agent's gate at 1bbeba8 (2257/2257, run vpu-20261119T205506-2488-c5528f). **No code changed after it** (`git diff --name-only 687485a HEAD -- src scripts test dashboard` is empty; only docs since).
- **Flip gate** (once per plan, D-68): `check-knownbug-flips.ts --head --since 98059ff` at 3359d57: `FLIPS OK named=AUD-BUY-029,AUD-EXIT-001,AUD-EXIT-004,AUD-EXIT-006,AUD-EXIT-011,AUD-EXIT-024,AUD-EXIT-026,AUD-TX-032 flipped=`; judged again on the 1bbeba8 gate's report (covers the export-only refactor 0b25e70, same src tree since): same line. No src change since.
- **Census:** 25 transaction-signing sites (locked 13, unlocked 12, all in scripts/; unknown 0; dead 0), floor 24 (the Wave C gate ratchets it to 25). The new privateApproval.ts approve site and the fallback approve(0) site are locked.
- **Types and mocks:** tsc clean on tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json and tsconfig.fork24.json; check-realpath-mocks and check-vi-mock-paths 0 violations.
- **Register** at 191c3b0 (this agent): check.ts --stage partial, consolidation, triage RESULT PASS fail 0 pending 0; --stage phase24 --through-wave B RESULT PASS fail 0 pending 26 (all wave C).
- **Task 9 verify** (the plan's node one-liner and the URL grep): pass. 24-20 Task 3's mechanical check on 24-FORK-POSTFIX.json: exit 0.

## The post-fix fork replay (Tasks 7-9)

- **Run 1 (2026-11-19 19:00 local):** 4 of 6 passed; POSTFIX-V3RUG-antirug and POSTFIX-TAXED-routine reached no candidate because every test-side buy was refused by the node ("maxFeePerGas ... too low for the next block, which has a baseFeePerGas of 10000000000"): ethers priced the test's own sends from the pinned block, below the 10 gwei base fee set after the pin (D-97). A test DEFECT, no production code reached; repaired in 687485a with explicit test-side fees (D-99), three offline unit cases with mutation REDs, the end gate run again. Run 2 did not run (the `&&` chain stopped).
- **Second attempt (2026-11-19 19:49 local):** run 1 and run 2 both passed 6/6 (run 2 wrapper: verdict untouched, run vpu-20261120T004932-23260-11e319, child exit 0, manifest equal, ledger ok; ledger kinds fork-shell-key 2, net-allow 156, worker-start 1); both reports printed `clean` under `--check-secrets` in the operator's shell. Report sha256 d38ae910e59d24c339a1d3d2a9c5c60dac0cdc55d14232fb2e85122d951aff00 and e1ef5307a2dc62e5b17a145320b834632e0cf7f748e98fa4e20931e15fe77c29.
- **Same blocks and results in both runs:** yes, for all 11 items of the 6 cases (LADYS 17216118, PEPE V3 17065792, HORSE 18401608, V3 rugs 25905048 / 25905450 / 25902449, taxed 26417187 x3 and 25867187, APPROVAL 17216118). The raw results differed only in the 38 swap transaction hashes (the swap deadline is signed from the wall clock; the 30 approval hashes are identical); D-100 moves every hash into `txHashes`, after which the results are byte-identical.

| Case | Premise row re-checked | What the bot's real code did | Verdict |
|------|------------------------|------------------------------|---------|
| POSTFIX-LADYS-routine | OD-14 (D-28) | floored V2 sell (quote net of the assumed 1000 bps maximum tax; floor 8499270302956640 wei) landed first attempt, proceeds 9940122798949119 wei, decoder equals the balance change | agrees |
| POSTFIX-V3-routine | OD-14 (D-28) on V3 (no 24-04 row) | floored V3 sell landed, proceeds equal to the QuoterV2 quote, above the floor | agrees |
| POSTFIX-HORSE-antirug | OD-14 as re-ruled by D-59 | approve-at-buy private; anti-rug sell signed amountOutMin 0; after the replayed removal it reverted (TransferHelper: TRANSFER_FROM_FAILED), exactly the 24-04 fact D-59 accepted | agrees |
| POSTFIX-V3RUG-antirug | OD-14 as re-ruled by D-59; D-55 | all three captured V3 rugs ran (no D-55 gap); each anti-rug sell signed amountOutMinimum 0 and reverted in the emptied pool (no reason string), as 24-04 recorded | agrees |
| POSTFIX-TAXED-routine | D-28+D-34 (OD-14) and D-34 (OD-39) | all 8 sells (3 taxed, 1 control; measured tax and chain maximum) signed the fee-on-transfer-safe call with the net-of-tax floor and executed above it | agrees |
| POSTFIX-APPROVAL | D-31 (no 24-04 row) | approve-at-buy went private, allowance equal to the held amount, inside the routine leg ceilings | agrees |

No row contradicts a premise, so no operator re-ruling is needed before 24-20.

## Files Created/Modified

- `src/exitEngine.ts` - routine floors (`sellQuoteForFloor`, `routineSellFloor`), the no-floor outcome and its alerts, exact-bps fallback, supporting-variant builders, `exitLegForReason`, ensureApproval through approvePrivatelyLocked, requote after approval, run-ticket finish; exports for the replay (0b25e70)
- `src/utils/privateApproval.ts` (new) - approvePrivately / approvePrivatelyLocked, takeover path, reset-first
- `src/utils/nonceAuthority.ts`, `src/utils/exitManager.ts` - the exit-run hold (AUD-TX-032) and its handoff
- `src/bot.ts` - approve-at-buy after arming; sell tax carried to the exit monitor; V3 taxed-token refusal; deliberate public buy tip cap
- `src/utils/envNumber.ts`, `.env.example`, `test/.env.test` - `EXIT_NULL_QUOTE_ALERT_COUNT`
- `scripts/red-proof-conversions.ts` - mutant find texts moved with the code (same mutations)
- `test/fork/phase24/production-sell-replay.fork.test.ts`, `forkCaptureRelay.ts`, `forkKit.ts`, `forkResults.ts`, `tsconfig.fork24.json` - the replay
- `.planning/phases/24-capital-safety-fixes/24-FORK-POSTFIX.json` - the two runs, the comparison note and the premise rows
- 19 recordings re-recorded (AUD-EXIT-001 and AUD-EXIT-004 removed from every SUSPECT tag)

## Operator rulings (verbatim, with their records)

- **D-92 (OD-37; an operator exception to D-31; 2026-11-19):** the operator selected "Public, capped (Recommended)": "D-92: the fallback's approval goes in the public mempool, fee-capped, right before the public sell. It reveals nothing the public sell itself doesn't reveal a moment later, and it doesn't depend on the relay that just failed, so the fallback exit can always proceed. Every other exit approval stays private per D-31. Recorded as an operator exception to D-31." (option label and description the orchestrator's; rejected: "Private, as D-31 says"). Recorded in 24-CONTEXT.md and `.planning/audit/reviews/FALLBACK-APPROVAL-REVIEW-01.json` (f99760b).
- **D-93 (OD-45; AUD-TX-032, ESC-TX-02; 2026-11-19):** the operator selected "Fix now, in the lock (Recommended)": "Fix it in 24-16 before approve-at-buy: a routine sell or approve-at-buy that paused for an emergency exit doesn't take the wallet back until that exit has finished BOTH uses (bounded by the exit's own 60 s timer). The emergency sell is signed at the first pause; routine sells and approve-at-buy just wait a bit longer. Own fix commit and proof; the failing test is already committed. Covers every case." (rejected: "Fix now, exit side only", "Defer to a 24.x phase"). Recorded in 24-CONTEXT.md, ESC-TX-02 and `.planning/audit/reviews/TX032-REVIEW-01.json` (db271b2; the file name follows check.ts's TRIAGE-REVIEW-01 id form).

## Decisions Made (executor, D-68 decide-or-stop)

- **D-90:** AUD-EXIT-026's claim runs at the anti-rug fallback's `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` 12.4 %: the plan's "2.4 %" cannot be configured (routine exit slippage is a hard-coded 5 %).
- **D-91:** computePublicMinOut delegates to floorFromQuote for every real quote; a 0 quote and a floor rounding to 0 keep today's 0 (refusing would skip a sell into a drained pool, which D-59 rejected).
- **D-94:** the AUD-TX-032 run hold applies to every release of an unfinished priority exit run (no routine op, a new buy included, starts between an anti-rug exit's approval check and its sell); a settled D-57 lending turn releases as usual, so the lender resumes after the exit.
- **D-95:** approve-at-buy reads no allowance; it estimates the direct approval and resets first only if that estimate fails (reading the allowance failed 23 of 48 tests in 5 realpath files on a harness that answers no allowance read for a just-bought token); exit-time approvals use the allowance ensureApproval just read.
- **D-96:** the replay's capture seam is the strategy's relay endpoint (`mevConfig.relayUrl` -> forkCaptureRelay), because production has no slot for an injected strategy object; it runs more production code (the Flashbots strategy itself), with no src switch, flag or env key.
- **D-97:** after each pin the next block's base fee is set to 10 gwei so the production fee ceilings are not refused by the pinned block's own fee market, and both runs price alike; both base fees recorded.
- **D-98:** the operator line adds `cd` to the repo, `rm -f` of stale postfix reports, and `--check-secrets` on both reports before any agent reads them.
- **D-99:** the run 1 repair puts explicit fees on the test's own sends (floor = the set base fee) instead of dropping D-97 or mining a block after the pin.
- **D-100 (this agent):** the replay compares runs by result, not by transaction hash: every hash moves from `result` into the row's `txHashes` (recorded in the file's `comparison` note). Why: a hash identifies signed bytes, and the production swap deadline is the wall clock, so the swap hashes can never match across runs while every amount, floor, fee, nonce, block, status and proceeds does; the approval hashes (no deadline) match, which confirms the cause. Re-running could not remove it, so no third operator run was asked for; nothing is dropped.
- **D-101 (this agent):** AUD-TESTI-038 (the capture relay forwards identical bytes once per file) is registered for Phase 29 and not fixed here: a test change now would need the end gate again and a third operator replay to keep the recorded runs and the test code in step, and it changes no verdict (the same production path landed first time wherever its bytes were new).

## Severity changes and new registrations (operator standing instruction of 2026-11-11, no stops for grading)

- **AUD-TX-032, new S1** (EXPOSURE), registered by the second agent (b4b816d) under D-STOP-THE-LINE; the stop went to the operator, who ruled D-93; added to the Phase 24 population as a wave C addition (OD-45, D-03), fixed in 6aa4148, proof a9467e6.
- **AUD-TESTI-038, new S4** (capital none, confirmed, owner Phase 29), registered by this agent (191c3b0), graded under the operator's instruction "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading".
- No severity of an existing finding changed.

## Deviations from Plan

### Auto-fixed and recorded issues

**1. [Rule 1 - Bug, test-only] The replay's test-side buys were priced from the pinned block**
- **Found during:** Task 8 run 1 (Task 9 repair route)
- **Issue:** every refused cap was exactly 2 x the pinned block's base fee + 1 gwei, below the 10 gwei base fee D-97 sets (introduced with D-97 in 1bbeba8)
- **Fix:** `forkSendFees` and a `fees` argument on `v2Buy`; every test-side send carries it; no assertion changed
- **Files modified:** test/fork/phase24/forkKit.ts, production-sell-replay.fork.test.ts, test/unit/forkKit.test.ts
- **Verification:** 3 offline cases (30/30) with two mutation REDs reproducing run 1's refused cap (1328283430n); end gate again; operator runs 6/6 twice
- **Committed in:** 687485a

**2. [Plan-text gap] Run comparison by transaction hash is impossible (D-100)**
- **Found during:** Task 9; **Fix:** hashes moved to `txHashes`, the rule recorded in the file; **Committed in:** a1a9cdc

**3. [Test defect, registered not fixed] AUD-TESTI-038 (D-101)**
- **Found during:** Task 9 (POSTFIX-APPROVAL took 109 s against LADYS's 16 s at the same block; the taxed case 503 s); **Fix:** registered with its recommendation; recorded in each affected premise row; **Committed in:** 191c3b0

**4. Earlier agents' recorded deviations** (detail in their hand-offs under `orchestrator/handoffs/24-16/`): the TX032-REVIEW-01.json name; the two watchdog-timing setup edits (AUD-TX-032's claim and AUD-EXIT-004's step-aside case dispatch the anti-rug exit two blocks into the routine attempt); drivePublic's gap-aware mining in AUD-EXIT-004.test.ts; the recordingsGuard AC-23 repair (07fc0a8); AUD-EXIT-024's fix also covers the public fallback's own approval; the Task 4 test-setup edits listed in fbd5225's body (no claim, correct or actual text changed; for 24-20's assertion-edit review); new replay files beyond the plan's list (forkCaptureRelay.ts, its unit); forkResults.ts's id rule widened for the plan's case ids; tsconfig.fork24.json includes the relay unit; short signed-call labels plus selectors in the fork records; the refactor 0b25e70's realpath and flip checks judged at the end gate (same src tree, D-61 (f)); the be9ea85 TESTI re-audit row (881fb95 had left the triage stage failing).

---

**Total deviations:** 1 auto-fixed test bug (Rule 1), 1 plan-text gap decided (D-100), 1 test defect registered (D-101), plus the earlier agents' recorded setup and naming deviations.
**Impact on plan:** none on trading behavior beyond the plan and its rulings; every fix is proven at its own commit.

## Mutation REDs (plain cases; run and reverted before their commits)

- AUD-EXIT-001: both `no-sell-quote-retries-past-routine-max-failures` cases under "the no-floor outcome goes through keepMonitoringFailedHeld" (no-floor ops 5, expected 7) and "the no-floor alert is sent on every no-floor poll" (alerts 7, expected 1); RED at the fix parent for both and for `resumed-v2-position-assumes-max-sell-tax` (minOut 0n).
- AUD-EXIT-006: `public-fallback-v2-sell-fot-safe` under "the fallback encodes plain swapExactTokensForETH".
- AUD-TX-032: run-hold-bound-watchdog-abort and -no-signal ("the hold has no bound"), run-hold-two-antirug-exits ("one run's finish ends every run's hold"), run-hold-not-for-ticketless-priority-op ("every priority release holds").
- AUD-EXIT-004: antirug-sell-behind-approve-at-buy under "approve-at-buy's settle never steps aside" and under "AUD-TX-032's run hold removed" (it passes because of the AUD-TX-032 fix); antirug-takeover-of-stuck-approve-at-buy under "approvePrivatelyLocked ignores the takeover grant"; antirug-takeover-of-settling-approve-at-buy-below-ceiling under "approve-at-buy treats preempted-by-antirug as a failure and re-sends its approval".
- AUD-EXIT-024: normal-token-short-allowance-one-approval under "reset whenever the allowance is non-zero and short"; the unit fallback case under "the fallback approval never resets".
- AUD-EXIT-011: the unit private-path case under "the private path keeps its pre-approval floor".
- forkCaptureRelay unit: no dedupe ("expected length 1 but got 4"); revert result without `error`. forkKit unit: forkSendFees without the floor; v2Buy dropping its fees.
- Red-proof mutant groups: v2-exit-monitor-last and v3-fee-tier-dropped find texts updated (RED-OK, bot wiring 7 mutants, 10 control); the reason group re-run after fbd5225: 7 RED-OK lines; manifest MANIFEST-OK.

## New and converted test files (for 24-20's AC-10 run)

- **New:** test/realpath/triage/AUD-EXIT-026.test.ts, test/realpath/triage/AUD-BUY-029.test.ts, test/realpath/triage/AUD-EXIT-024.test.ts, test/realpath/triage/AUD-TX-032.test.ts, test/unit/forkCaptureRelay.test.ts; test/fork/phase24/production-sell-replay.fork.test.ts (fork project, outside the gate's projects; its repeatability is the operator's two runs, AC-53).
- **Converted or changed:** test/realpath/triage/AUD-EXIT-001.test.ts, AUD-EXIT-006.test.ts, AUD-EXIT-004.test.ts, AUD-EXIT-011.test.ts, AUD-EXIT-003.test.ts, AUD-EXIT-014.test.ts, AUD-EXIT-015.test.ts, AUD-EXIT-022.test.ts, AUD-TX-002.test.ts, AUD-TX-012.test.ts, AUD-TX-029.test.ts, AUD-TX-031.test.ts, AUD-ANTIRUG-004.test.ts; test/realpath/nonceLock.test.ts, recordingsGuard.test.ts, harnessCapture.test.ts; test/realpath/scenarios/flashbots-v2.test.ts, flashbots-v3.test.ts, otherRoutes.test.ts, riskAndFees.test.ts; fixtures test/realpath/triage/fixtures/AUD-EXIT-001-sell-path.ts, AUD-EXIT-002-position.ts, AUD-API-001-dashboard-sell.ts (their users too); test/integration/anti-rug/botWiring.test.ts, test/integration/v3HoneypotIntegration.test.ts; unit: test/unit/forkKit.test.ts, exitEngineSell.test.ts, exitEngineZeroBalance.test.ts, bot/deliberateBuyArmMonitoring.test.ts, bot/noDoubleBuyReconcile.test.ts, exitEngine/antiRugReason, computePublicMinOut, exitInclusionLadder, exitWorkerRealPath, failedExitBalanceTruth, noDoubleSellReconcile, opEnrichment, partialSellDecoupled, mevStrategies/inclusionReconciliation.

## Harness limits relied on (plan notes)

AUD-BUY-016 is fixed (24-11) and AUD-ANTIRUG-025 (24-07) and AUD-TX-028 (24-12) are fixed, so no test of this plan relies on those limits; approve-at-buy tests hold in-flight work at the Flashbots simulation or the bundle's target block, never on a held HTTP read.

## Issues Encountered

- **AUD-TESTI-035 recurrence:** `test/unit/rails/dotenvSrcSkip.test.ts` "(f) production path without VITEST" failed once at 7781 ms in the second agent's unit+integration run (2026-11-19 15:35 UTC, rail ledger run-20261119T153534), the second occurrence after 24-12's (run-20261118T013503, before any 24-16 code); the same run with the same work passed 164 files 1503/1503 with (f) green, and 62 direct child runs under CPU load all passed. Not caused by 24-16 (the probe's module closure was untouched); root cause still open (candidate: pino's asynchronous stdout flush racing the probe's verdict line). Evidence added to the finding (79f18ff); a rail boundary file, not touched. The file passed in both end gates (1bbeba8, 687485a).
- **Fork run 1's failures** (above) were one test defect, repaired; no fork ANSWER contradicted anything.

## User Setup Required

None new. The fork replay used the operator's archive RPC URL (`ETH_FORK_RPC_URL`), typed at a hidden prompt in the operator's own shell; it is never stored.

## Operator items carried (not resolved here)

- Confirm the BSC, Base and Arbitrum gas ceilings and tip floor/step defaults before enabling those chains.
- Add `TELEGRAM_ALLOW_MODE` to the real `.env` before the next start.

## Next Phase Readiness

- Ready for 24-17 (exit monitor, outcomes and records): `sellQuoteForFloor`, `exitLegForReason`, the no-floor non-signing outcome and `EXIT_NULL_QUOTE_ALERT_COUNT` are in place for D-29 and D-35's `handleNonClosingExit` (countsAsFailure false).
- 24-18 reuses `sellQuoteForFloor` and extends `exitLegForReason` with operator-emergency.
- 24-20 (Wave C gate): 24-FORK-POSTFIX.json passes its Task 3 check; 8 wave-C records to validate; census floor to ratchet to 25.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-20*

## Self-Check: PASSED

- Files exist: src/utils/privateApproval.ts, test/fork/phase24/production-sell-replay.fork.test.ts, test/fork/phase24/forkCaptureRelay.ts, .planning/phases/24-capital-safety-fixes/24-FORK-POSTFIX.json, the 8 proof records in proofs/wave-C/, .planning/audit/findings/AUD-TESTI-038.json.
- Commits on this branch: every sha in the Task Commits table is an ancestor of a1a9cdc.
