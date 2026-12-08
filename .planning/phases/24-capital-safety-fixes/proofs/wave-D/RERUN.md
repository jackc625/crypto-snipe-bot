Executed by an agent that wrote no Phase 24 fix (the plan 24-21 phase-close executor, slice 1, a fresh agent, 2026-11-20); this plan changes no src/, scripts/*.ts or dashboard/ file.

# Wave D: final R9, AUD-SCRIPTS-002 closure, AC-49 scan, final register check

Basis: operator ruling D-120 (24-CONTEXT.md) for the rest of Phase 24. This plan runs no revert proof of a fix, no flip gate and no full suite. It keeps the R9 check on the final schema and the final register check.

## Final R9 (schema 7 to 17)

- Command: `scripts/verify-prod-untouched.ts --manifest C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json -- node node_modules/ts-node/dist/bin.js scripts/check-real-db-migration.ts --expect-version 17 --out .planning/phases/24-capital-safety-fixes/r9/final-7-to-current.json`, at head 1c34f84.
- Result: `R9 PASS schema 7 -> 17`. Versions asserted: 8, 9, 10, 11, 12, 13, 14, 15, 16, 17. 11 tables, rows equal, kill switch unchanged. The second migration changed nothing. The schema-16 build refused the result (`DB_REFUSED_NEWER_SCHEMA`). Work folder removed. No failures.
- The run printed `risk facts equal false`. I checked the cause before calling the run a pass: `risk_facts.changed_on_purpose_by` is `[9, 10, 11]`, which is `R9_RISK_FACTS_CHANGED_BY` in scripts/check-real-db-migration.ts:788. Schema 9 moves landed failed buys back to pending, schema 10 converts buy amounts to wei, and schema 11 links sell rows to their buys. The R9_ASSERTIONS entries for those versions state the expected values, and they passed. The pre and post hashes (85ed206c… to bf83e4d9…) are the same ones the 24-19 report `r9/schema-v17.json` recorded.
- Wrapper: `verdict: untouched | run vpu-20261120T142703-5200-dd300e | child exit 0 | manifest: equal`. All six data/ files equal the baseline manifest.

## AUD-SCRIPTS-002: closure basis (AC-13)

- Escalation ESC-SCRIPTS-01 (2026-11-07). The operator's words, verbatim: "Acknowledge. Decide in phase 29". The S1 is acknowledged and the fix is owned by Phase 29 (HYG-03). The signer-exclusion question on card SCRIPTS-01 is open for the Phase 29 discussion.
- `revert-proof.ts AUD-SCRIPTS-002 --out proofs/wave-D/AUD-SCRIPTS-002.json` exited 3 and printed `NO FIX COMMIT AUD-SCRIPTS-002: no commit in a4b64b6..HEAD carries "Fixes: AUD-SCRIPTS-002"`. The record is `kind: "no-fix-commit"`, and `revert-proof.ts --validate ... --id AUD-SCRIPTS-002` printed `PROOF VALID AUD-SCRIPTS-002 provedAt=none`. The tool never reports this as a passing proof.
- AUD-SCRIPTS-002 keeps its `knownBug` (24-02 rule 9). The 12 unlocked signing sites in the census are all in its scripts: scripts/addLiquidity.ts (5), scripts/deploySepoliaTest.ts (5) and scripts/recover-sell-ladys.ts (2). There are 0 unlocked src/ sites.

## AC-49 scan

- SUSPECT tags in test/realpath/recordings/*.jsonl name only AUD-ANTIRUG-015 (10), AUD-ANTIRUG-024 (19), AUD-BUY-037 (2) and AUD-EXIT-027 (6). All four are out of scope (S3, not in the population). In-scope count: 0.
- `knownBug(` calls name AUD-ANTIRUG-024, AUD-BUY-009, AUD-DB-005, AUD-EXIT-027, AUD-SCRIPTS-001, AUD-TX-006 and AUD-SCRIPTS-002. The first six are not in the population (all S3, owned later). AUD-SCRIPTS-002 is the escalated exception that the plan allows.

## Final register check (dry run, Task 1)

- `check.ts --stage phase24` (final) printed `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` at head 1c34f84. There are no non-PASS lines, so I list none.
- The population is 114 entries: 107 frozen plus the additions. 113 are verified/fixed. The other one is AUD-SCRIPTS-002 (confirmed, escalated, above).
- Across the whole register, confirmed S0/S1 entries outside fixed and verified are only AUD-SCRIPTS-002 (ESC-SCRIPTS-01), plus AUD-ANTIRUG-011 and AUD-CENSUS-002. Those two are duplicates of AUD-EXIT-013 and AUD-BUY-007, both S1 and verified/fixed, and they carry escalations ESC-EXIT-01 and ESC-CENSUS-01 (ROADMAP criterion 5, AC-03).
- No population candidate is still unreproduced, and no S0/S1 registered during Phase 24 lacks an owner. The one mid-phase S1, AUD-TX-032 (ruling D-93), was fixed in 24-16 and verified at the 24-20 Wave C gate. So Task 2 has nothing to put to the operator.

## Proof records re-validated (Task 3, independent of check.ts)

- Every proof record under proofs/wave-A to proofs/wave-D was validated with `revert-proof.ts`'s own `validateProofRecord` and `buildProofFacts`, at head 203e1595. `<ID>.json` was checked as that ID and `pinned-*.json` with no ID; `GATE-RESULT.json` was skipped. The per-file CLI (`--validate`) took about a minute per record, mostly ts-node start-up. So the same two functions ran in one process, with the facts built once. To confirm the batch gives the CLI's result, the per-file CLI was also run on the first three wave-A records, and all three printed PROOF VALID.
- Valid records per wave: A 28 (25 findings and 3 pinned), B 58, C 16, D 1 (the AUD-SCRIPTS-002 no-fix-commit record). Total 103, with 0 invalid.
- The wave A, B and C gate records are passes: A at e8cc1a7, B at 94e7de2, C at 4fd260b.
- Wave B and C entries closed under D-120 have no proof record. Their closure is the failing `test(` commit before the `Fixes:` commit, and check.ts judges it (24-CONTEXT.md D-120, Tooling).

## Census (Task 3)

- `check-signing-census`: 28 transaction-signing sites (locked 16, unlocked 12, unknown 0, dead 0), floor 24, 0 problems. Every unlocked site is in scripts/ (AUD-SCRIPTS-002, Phase 29). There are 0 unlocked src/ sites.
- The floor (24) is below the measured count (28). The plan's AC-64 check (floor equals measured) does not hold. Under D-120 the census ratchet was cut at the Wave C gate and for this plan (the slice notes say "do not ratchet it; report the line"), so the floor stays at 24. The gate still fails on any new unlocked site, so the safety half of AC-64 (0 unlocked src/ sites) holds.

## Final register check (Task 3)

- At head be06234b, after the renders: `check.ts --stage phase24` printed `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0`, and `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0`.
- Both registers were re-rendered. AUDIT-FINDINGS.md caught up with the status changes from 24-16 to 24-20 (renders were cut under D-120): 326 findings, S0 1, S1 54, S2 92, S3 107, S4 72. OPERATOR-DECISIONS.md was already current.
- Full suite: none in this plan (the card's slice notes). The code is byte-identical to the Wave C gate head 4fd260b: `git diff 4fd260b8..HEAD -- src test scripts dashboard package.json` is empty. So the gate's full run (314 files, 2363/2363, rails 0/0) is the full run of the final code.
