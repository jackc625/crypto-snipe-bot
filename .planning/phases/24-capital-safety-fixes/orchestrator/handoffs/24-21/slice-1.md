# 24-21 slice 1 hand-off (Tasks 1-4; Task 5 returned as the operator checkpoint)

Executor: a fresh agent that wrote no Phase 24 fix, and that changed no src/, scripts/*.ts or dashboard/ file.

## Result

- Task 1. Final R9 7 to 17 PASS on a copy of the 2026-11-14 baseline (`r9/final-7-to-current.json`; data/ untouched, manifest equal, run vpu-20261120T142703-5200-dd300e). AUD-SCRIPTS-002 has a no-fix-commit record (exit 3, PROOF VALID; ESC-SCRIPTS-01, "Acknowledge. Decide in phase 29"). AC-49: 0 in-scope SUSPECT tags. `check.ts --stage phase24` (through D): RESULT PASS fail=0 pending=0, with no non-PASS lines.
- Task 2. Skipped: nothing to review. No population candidate is still unreproduced. The only mid-phase S1, AUD-TX-032, was fixed in 24-16 and verified at 24-20. The other confirmed S1s outside the population, AUD-ANTIRUG-011 and AUD-CENSUS-002, are duplicates of the verified AUD-EXIT-013 and AUD-BUY-007, with escalations.
- Task 3. Every proof record under proofs/wave-A..D is valid (A 28, B 58, C 16, D 1; 0 invalid). The gate records for A, B and C are passes. The final `check.ts --stage phase24` (at be06234b) printed RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0, and `--stage triage` printed PASS. AUDIT-FINDINGS.md was re-rendered (OPERATOR-DECISIONS.md was already current). STATE.md got the phase-end update, and ROADMAP now shows 24-17..24-20 done (20/21). No review record: the operator was not asked.
- Census: 28 transaction-signing sites (locked 16, unlocked 12, unknown 0, dead 0), floor 24, 0 problems. All 12 unlocked sites are in scripts/ (AUD-SCRIPTS-002); there are 0 unlocked src/ sites. The floor was not ratcheted (D-120). So the AC-64 "floor equals measured" check reads 24 vs 28, and Task 3's automated verify would fail on that one line.
- Task 4. Rehearsal PASS: the final code's preflight ran on an unmigrated schema-7 copy and printed the pending note "schema upgrade pending: 7 → 17; run npm run db:upgrade (it takes a fresh backup first) before starting the bot". The copy was unchanged, 0 secret values were seen, the work folder was removed, and data/ was untouched (run vpu-20261120T144257-13940-9430fd). The preflight inside it exited 1, which is expected: in the railed child no RPC can be reached, and the tool accepts 0 or 1. test/realpath/preflightKeys.test.ts: 5/5 passed, nonLoopbackAllowed 0, telegramAllowed 0. `24-R10-PREFLIGHT.json` is written with status awaiting-operator.

## Commits

- 203e1595 docs(24-21): final R9 and closure dry run
- be06234b docs(24-21): R10 operator step prepared
- 33e3acaf docs(24-21): Phase 24 closure check PASS
- (this file) docs(24-21): slice 1 hand-off

## Findings fixed

None. This plan lands no fix (D-56), and no new bug was found or registered.

## Tests run

- test/realpath/preflightKeys.test.ts (railed): 1 file, 5 tests, 0 failed, 0 unhandled.
- No full suite (card). The code is byte-identical to the Wave C gate head 4fd260b (`git diff 4fd260b8..HEAD -- src test scripts dashboard package.json` is empty), so that gate's 314 files and 2363/2363 tests cover the final code.

## New and converted test files

None.

## What the next slice needs (Tasks 6-8)

- The operator's pasted Task 5 lines. Check them against `24-R10-PREFLIGHT.json`: the command, the key-line format (`  SETTING <KEY> = <value> (<default|set>)`, inside pino JSON lines) and the 11 confirm_keys. Then record their keep/value answers and the wrapper verdict in that file. Write the operator's words verbatim; never invent them.
- If the verdict is not `untouched` and `manifest: equal`, Tasks 6 and 7 apply (evidence copy, a table diff on copies, an operator-ruled restore). Otherwise skip them and go to Task 8 (SEAL-24 after `seal-verify.ts --phase-scan`).
- If the operator fixes `.env` keys and re-runs, the backup step creates a new dated folder each time (`2026-11-20`, then `2026-11-20-1`, and so on). That is expected.
- The STATE.md Current Position still says awaiting operator. Update it at the plan's end, and run `roadmap update-plan-progress 24` once more after the SUMMARY exists.

## Decisions

- D-228: Task 1's AUD-SCRIPTS-002 no-fix-commit record was made even though the card says "no proof records". That list applies to fixes. This record is the AC-13 check for a finding that was not fixed: it runs no tests, and the plan's verify requires it.
- D-229: Task 2 skipped, because no population candidate is still unreproduced and every mid-phase S0/S1 has an owner. Recorded in RERUN.md.
- D-230: The 103 proof records were validated in one process with revert-proof.ts's own `buildProofFacts` and `validateProofRecord`. The per-file `--validate` CLI takes about a minute per record, mostly ts-node start-up. I spot-checked the CLI on 3 records and all were PROOF VALID. The script is in the scratchpad (batch-validate.ts) and is not committed.
- D-231: The census floor stays at 24 against 28 measured (slice notes: do not ratchet). The AC-64 equality is reported as not met, and 0 unlocked src/ sites is reported as met.
- D-232: No full suite in 24-21, because the card rules it out. The D-120 text in 24-CONTEXT.md says "once at the phase close (24-21)". The final code equals the Wave C gate head, so that gate's run covers it. The orchestrator may want to note this against the D-120 wording.
- D-233: confirm_keys has the 10 named keys plus ETH_FACTORY_RESCAN_BLOCKS (new in 24-11). It decides which missed launches are still evaluated, and so which ones can be bought. EXIT_NULL_QUOTE_ALERT_COUNT is new but excluded, because it only times an alert. All 38 other spec keys have the frozen code's default, so none is default-changed.
- D-234: The one-line command starts with `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot &&`, so it works from any Git Bash folder (the operator rule is one line only).
- D-235: The STATE.md phase-end update was done by hand edits (position, blocker lines, operating notes, progress 82/83, session), not with state.advance-plan or record-metric. No per-plan metric rows were added for 24-17..24-20: their SUMMARYs give no comparable duration or file counts.
- D-236: Task 4 was committed before Task 3 (be06234b, then 33e3acaf) because Task 3's validation run was long. The two do not depend on each other, and Task 4's precondition (the latest commit is docs) held.
- D-237: The tracer gate after Task 1 was not re-run end to end. Each part of its verify ran and passed during the task (R9 pass, exit 3 plus PROOF VALID, 0 SUSPECT). Re-running would duplicate the runs (test-run economy).

## Deviations

- [Rule 3] The final R9 printed `risk facts equal false`. I diagnosed it before passing the run: the facts change on purpose at schema 9, 10 and 11 (`R9_RISK_FACTS_CHANGED_BY`, check-real-db-migration.ts:788), and the hashes equal 24-19's `schema-v17.json`. Not a defect.
- [Rule 3] The rehearsal printed `preflight exit 1`. The cause is the railed child with no reachable RPC, and the tool accepts 0 or 1. Not a defect.
- AC-64: the floor-equals-measured line is not met, by ruling (D-231).
