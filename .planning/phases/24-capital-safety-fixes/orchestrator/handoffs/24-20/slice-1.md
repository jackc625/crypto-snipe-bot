# 24-20 slice 1 hand-off (the whole plan: the Wave C gate under D-120)

## Result

Wave C gate passed on the second run. Outdir: `C:\Users\jackc\AppData\Local\Temp\claude\6e5f7d5f059d8da4\5878b06e-31f5-47cf-a89e-af8247712e77\scratchpad\gate-C-2`. GATE_FAIL=0, head 4fd260b8. 314 files, 2363/2363 tests (unit 1237, integration 284, realpath 842), 0 failed, 0 unhandled. verify-prod-untouched verdict untouched, manifest equal, ledger ok, run vpu-20261120T133832-13724-83bb18, nonLoopbackAllowed 0, telegramAllowed 0. GATE-RESULT.json committed unchanged to proofs/wave-C/.

The first run (gate-C-1, at b7c6c8f0) failed 4 steps. Each was a test or setup defect, fixed below.

All 34 Wave C entries were promoted to verified. `check.ts --stage phase24 --through-wave C`: RESULT PASS fail=0 pending=0. `--stage triage`: RESULT PASS.

## Commits

- 65414dff test(24-20): harness AC-01 expects schema 17 after plan 24-19's two migrations
- 822b5fb8 test(24-20): move six mutant rows onto the Wave C source text
- f523ef98 behavior(24-20): the env snapshot records the per-chain anti-rug retry window AUD-ANTIRUG-004 added
- 34c1020d chore(24-20): the commit taxonomy check accepts a recording change ratified by a later behavior commit
- 4fd260b8 behavior(24-20): ratify c2e0e19's re-record of the V3 anti-rug scenario for AUD-ANTIRUG-003 (an empty commit)
- b181c128 docs(24-20): Wave C gate result (pass at 4fd260b8, 314 files, 2363/2363, rails 0/0)
- 8c045585 docs(24-20): promote the 34 Wave C entries to verified

## Findings fixed

None. This is a gate plan, and no new bug was found or registered.

## Gate fixes (first-run failures)

- Full suite, test/realpath/harness.test.ts AC-01: the assertion still expected schema 15. 24-19 added schema 16 and 17. Changed the literal to 17 (65414dff).
- Full suite, test/realpath/env/envMatrix.test.ts (131 tests): the AUD-ANTIRUG-004 fix 18d37c13 reads `<CHAIN>_ANTIRUG_RETRY_BLOCKS`, but the env snapshot was never re-recorded. Re-recorded with `npm run recordings:update`. The diff is additions only. Committed as a behavior commit citing AUD-ANTIRUG-004 (D-18), f523ef98. The check-recordings-compared failure (NEVER COMPARED / DIFFERS) was a knock-on effect of this one.
- red-proof-conversions --check-manifest: six rows had find text that Wave C changed. Each row now uses the new text and keeps its mutation, expected tests and message (822b5fb8). The rows were not re-run, because D-120 rules out mutation runs.
- check-commit-taxonomy: c2e0e19 `test(24-19)` changed a protected recording. History cannot be rewritten, and the checker had no way to accept such a commit afterwards. Added a ratification rule with 5 self-test cases (34c1020d). I reviewed c2e0e19's diff: it holds only the rugEventId fields, the closed-safe line and the virtual-clock shifts that follow from them. Then ratified it with 4fd260b8.

## Decisions (D-221 to D-227)

- D-221: Only the D-120 subset of Task 3 was done (gate, GATE-RESULT, promotion, SUMMARY). Not done: the 24-FORK-POSTFIX precondition, DASHBOARD-CHECKS.md, the census ratchet, the renders, and the Task 1/2 proof re-runs. The slice notes rule these out.
- D-222: In the harness test, the schema assertion stays a literal (17) and is not tied to CURRENT_SCHEMA_VERSION. Keeping the literal is stricter.
- D-223: The mutant rows moved onto the new text with the same mutations. multiplier-not-threaded's find is now the call's stable head. buy-submit-outside-lock keeps the new stop/pause re-check before the unlocked send.
- D-224: The env re-record went in as a behavior(24-20) commit citing AUD-ANTIRUG-004, with `Pinned-by: test/realpath/env/envMatrix.test.ts`. It has no Fixes line because the fix commit is 18d37c13.
- D-225: The taxonomy violation was fixed with a ratification rule, not an exemption list. A later behavior: commit has to carry `Ratifies: <sha>` and cite an ID that the ratified commit also cites, with that ID in both commits' trees. Every other Ratifies line fails closed. This keeps AC-41 tied to the time of the original commit.
- D-226: Promotion used `set-triage --id X --phase 24 --outcome fixed --status verified`. The 16 proof records also got `--proof <their record>`, as in 24-15. The 18 D-120 records were judged by the D-120 closure.
- D-227: The Wave C population is 34: the 33 wave-C IDs in phase24-population.json plus the addition AUD-TX-032 (wave C).

## Correction

- 8c045585's message says "15 with proof records ... 19 D-120 records". The correct split is 16 proof records (AUD-BUY-029, AUD-EXIT-001 to 007, 011, 013, 015, 021, 024, 025, 026, AUD-TX-032) and 18 D-120 records. The total of 34 is right. I did not amend the commit (rule).

## For the next step (24-21, the phase closer)

- The census measured 28 transaction-signing sites against floor 24 (0 problems). The ratchet was deferred under D-120, so the closer or the operator decides on it.
- The registers AUDIT-FINDINGS.md and OPERATOR-DECISIONS.md were not re-rendered (D-120).
- Operator items carried, not resolved: the BSC/Base/Arbitrum gas ceilings and tip floor/step defaults, and TELEGRAM_ALLOW_MODE in the real .env before the next start.

## New and converted test files

- None new. Changed: test/realpath/harness.test.ts, test/unit/commitTaxonomyGate.test.ts (5 new case names). New recordings: test/realpath/recordings/env/{ARB,BASE,BSC,ETH}_ANTIRUG_RETRY_BLOCKS.json.
