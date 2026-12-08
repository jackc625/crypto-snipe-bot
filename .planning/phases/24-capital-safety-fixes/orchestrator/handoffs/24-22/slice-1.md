# 24-22 slice 1 hand-off (Tasks 1-2)

## Result

- Task 1 (tracer). Card OD-75 (area SCRIPTS, options keep-current / fix-gate-tools) written in OD-74's shape, mapped `OD-75: [D-120]`, decided by set-ruling.ts (sha256 d50b443e). AUD-SCRIPTS-011 (CR-18, S2) registered, RED test committed with `set-triage --outcome confirmed`, fixed, converted to fixedBug, triage fixed with fix_commit c9299443bf1ba58422dd688e4f352e1d957cd17a. `check.ts --stage triage` RESULT PASS fail=0; `check.ts --stage phase24` RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0 (run after b7b94fcd, so every committed proof record was re-judged under the stricter validator: all still valid).
- Task 2. The other 111 findings registered in one commit (8101e602): 111 finding files, 111 `additions` rows (wave D, frozen 107 untouched), each ID appended to its mapped card's `findings` only (37 cards; card diffs touch only that list), and six S1 escalations. `check.ts --stage triage` RESULT PASS fail=0 pending=0; `check.ts --stage phase24` printed exactly `RESULT FAIL stage=phase24 through=D fail=111 pending=0 warn=0`: 111 FAIL lines, one per new ID, all "candidate/confirmed with no triage record; not closed" (94 candidate, 17 confirmed). No escalation text names a phase above 24.
- End of slice: unit+integration 166 files, 1521 tests, 0 failed, 0 unhandled (after 962f3195). tsc root, bot and dashboard: exit 0. check:commits RESULT PASS (0 violations, after 962f3195). check-realpath-mocks: 0 violations.

## Commits

- 394ef7eb docs(24-22): card OD-75 (gate tools, decided on D-120) and register AUD-SCRIPTS-011 (CR-18)
- b3755062 test(24-22): AUD-SCRIPTS-011 RED, validateProofRecord accepts a finding record with no fix commit and no provedAt
- c9299443 behavior(24-22): a finding proof record with no fix commit or no full-SHA provedAt is invalid (Fixes: AUD-SCRIPTS-011)
- b7b94fcd docs(24-22): AUD-SCRIPTS-011 triage fixed (fix c9299443)
- 8101e602 docs(24-22): register the other 111 Phase 24 code-review gap findings (wave D)
- 962f3195 refactor(24-22): rename revert-proof's Vitest argv local so the real-path mock gate accepts the module
- (this file) docs(24-22): slice 1 hand-off

## Findings fixed

- AUD-SCRIPTS-011 (CR-18): `validateProofRecord` (scripts/revert-proof.ts) now pushes a problem when no commit in the range carries `Fixes: <ID>` and when `provedAt` is not a 40-hex SHA. New self-test case (48/48 PASS).

## Tests run

- test/realpath/triage/AUD-SCRIPTS-011.test.ts: 1 file, 1 test, 0 failed, 0 unhandled (RED with knownBug before the fix; fixedBug after).
- `revert-proof.ts --self-test`: PASS 48/48.
- test/unit/realpathMockGate.test.ts: 10/10 after 962f3195 (it failed once in the first unit+integration run, see D-265).
- unit+integration (once, end of slice): 166 files, 1521 tests, 0 failed, 0 unhandled.

## New and converted test files

- New, converted to fixedBug in the fix commit: test/realpath/triage/AUD-SCRIPTS-011.test.ts.

## Register after this slice

Severities of the 112 (ID without "AUD-", review ID, grade):

| Plan | Findings |
|------|----------|
| 24-22 | SCRIPTS-011 CR-18 S2, SCRIPTS-012 WR-54 S2, SCRIPTS-013 WR-55 S2, SCRIPTS-014 WR-56 S2, SCRIPTS-015 WR-57 S3, SCRIPTS-016 IN-54 S3, SCRIPTS-017 IN-55 S3, SCRIPTS-018 IN-57 S3, SCRIPTS-019 IN-58 S3 |
| 24-23 | DB-028 CR-17 S2, DB-029 WR-30 S2, DB-030 WR-31 S2, DB-031 WR-32 S2, DB-032 WR-33 S2, ROOT-012 WR-35 S3, DB-033 WR-34 S2, DB-037 IN-29 S3, DB-034 IN-26 S3, DB-035 IN-27 S2, DB-036 IN-28 S2, DB-038 IN-30 S3 |
| 24-24 | ANTIRUG-028 CR-10 S1, ANTIRUG-030 CR-12 S1, ANTIRUG-031 WR-18 S1, ANTIRUG-034 WR-21 S1, ANTIRUG-029 CR-11 S1, ANTIRUG-033 WR-20 S1, ANTIRUG-036 IN-15 S3, TX-033 CR-13 S1, ANTIRUG-032 WR-19 S1, ANTIRUG-035 WR-22 S2, TX-034 WR-23 S1, TX-035 IN-17 S2, BUY-042 WR-52 S3, ANTIRUG-037 IN-18 S2 |
| 24-25 | BUY-043 CR-01 S1, DB-027 CR-02 S1, BUY-054 IN-04 S2, BUY-044 CR-03 S1, BUY-045 CR-04 S1, BUY-049 WR-04 S1, BUY-050 WR-06 S2, BUY-053 WR-08 S3, BUY-046 WR-01 S2, BUY-051 WR-07 S3, BUY-055 IN-06 S2, BUY-047 WR-02 S2, BUY-048 WR-03 S2, BUY-052 WR-05 S3, BUY-056 IN-07 S3, BUY-057 IN-08 S3 |
| 24-26 | TX-036 CR-14 S1, TX-038 CR-16 S1, TX-045 IN-21 S3, TX-047 IN-23 S3, TX-048 IN-24 S3, TX-037 CR-15 S1, TX-039 WR-24 S1, TX-042 WR-27 S2, TX-040 WR-25 S1, TX-041 WR-26 S2, TX-046 IN-22 S3, TX-043 WR-28 S2, TX-044 IN-20 S3, TX-049 IN-25 S2, EXIT-029 IN-12 S3 |
| 24-27 | EXIT-030 CR-05 S1, EXIT-031 CR-06 S1, EXIT-032 CR-07 S1, EXIT-033 CR-08 S1, EXIT-042 IN-09 S4, EXIT-034 CR-09 S1, EXIT-035 WR-10 S2, EXIT-036 WR-11 S2, EXIT-037 WR-12 S2, EXIT-038 WR-13 S2, EXIT-039 WR-14 S2, EXIT-040 WR-15 S3, EXIT-043 IN-10 S3, EXIT-041 WR-16 S2, EXIT-044 IN-11 S2, EXIT-045 IN-13 S3, EXIT-046 IN-14 S2 |
| 24-28 | API-019 WR-36 S1, API-020 WR-37 S2, API-021 WR-38 S2, API-022 WR-39 S3, API-030 IN-41 S3, API-031 IN-42 S3, DASH-012 WR-40 S2, DASH-014 WR-45 S3, DASH-018 WR-53 S2, DASH-019 WR-41 S3, DASH-021 WR-44 S3, API-023 WR-46 S2, API-024 WR-47 S2, DASH-025 IN-49 S4, API-025 WR-51 S3, API-027 IN-38 S3, DASH-015 WR-48 S3, API-026 IN-36 S3, API-028 IN-39 S2, DASH-020 WR-43 S3, API-029 IN-40 S3, DASH-013 WR-42 S3, DASH-016 WR-49 S3, DASH-017 WR-50 S3, DASH-024 IN-48 S4, DASH-026 IN-50 S3, DASH-022 IN-43 S3, DASH-023 IN-44 S4, DASH-027 IN-51 S3 |

Totals: 25 S1, 40 S2, 43 S3, 4 S4 (the 111 plus SCRIPTS-011 at S2). No S0.

S1 escalations (area-batch, operator_response = the D-254 selection, ruling `fix-in-the-phase-24-gap-plans-d-254`): ESC-ANTIRUG-06 (ANTIRUG-028..034), ESC-TX-03 (TX-033, -034, -036..-040), ESC-BUY-06 (BUY-043, -044, -045, -049), ESC-DB-02 (DB-027), ESC-EXIT-02 (EXIT-030..034), ESC-API-02 (API-019).

Next free IDs: AUD-SCRIPTS-020, AUD-DB-040 (DB-039 is held for IN-31, which 24-23 registers), AUD-ROOT-013, AUD-ANTIRUG-038, AUD-TX-050, AUD-BUY-058, AUD-EXIT-047, AUD-API-032, AUD-DASH-028. Next free escalations: ESC-ANTIRUG-07, ESC-TX-04, ESC-BUY-07, ESC-DB-03, ESC-EXIT-03, ESC-API-03, ESC-SCRIPTS-02, ESC-DASH-01, ESC-ROOT-01.

## What the next slice needs (Tasks 3-4)

- SCRIPTS-012..019 are registered with no triage record. Each RED commit must also run `set-triage --outcome confirmed --test-id <ID>` (check.ts:854-866 fails triage on a knownBug whose finding has no triage record), as Task 1 did.
- A triage test that imports a scripts/ module puts that module under the AC-02 real-path mock gate (scripts/check-realpath-mocks.ts, run by test/unit/realpathMockGate.test.ts): a local identifier named `vi` or `vitest` in it is refused as a vi-escape. Check the module before importing it (scripts/check-knownbug-flips.ts, check-real-db-migration.ts, db-upgrade.ts, fork-capture.ts, check-commit-taxonomy.ts) with `node node_modules/ts-node/dist/bin.js scripts/check-realpath-mocks.ts`.
- `check.ts --stage phase24` took about 7 minutes here (two runs), not 4: background it and poll in loops under 120 s (the Bash call timeout is 120 s by default).
- After each fix + set-triage fixed, phase24's fail count drops by one per finding; slice 3 expects fail = 111 minus the plan's 8 remaining SCRIPTS fixes = 103 at the plan's end.

## Decisions and deviations

- D-261: grades are mine under the standing instruction, from each heading, its Issue text where needed and 24-VERIFICATION.md's reach column: CRs on a reachable money path S1; misconfiguration-only or second-chain-only CRs S1 only when the condition is a supported setup (CR-15 S1, CR-17 S2); gate tools S2 when they can pass wrongly, S3 when fail-closed (WR-57); display-only and telemetry items S3, UI polish S4.
- D-262: OD-75 `capital: false` (the tools sign nothing and never touch a runtime path); recommendation fix-gate-tools under D-254.
- D-263: six 24-REVIEW.md File: refs do not match their file at 1fc79b69 (past the end or drifted: CR-07 exitWatchdog.ts:163-168, WR-41 EmergencyJobPanel.tsx:165-169, WR-44 PauseBanner.tsx:158-186, WR-49 AntiRugMonitorTile.tsx:254-259, IN-43 and IN-44 FrontrunDistributionPanel.tsx). Their evidence cites the real site found by its code, and the note says what the review cited. Every other ref is in range (checked by line count; spot-checked by content).
- D-264: `sibling_sites_checked` says plainly that sites were not searched again at registration and that the fix plan checks them; `reported_by` names the reviewer slice and reviewer ID from 24-REVIEW.md, plus this executor.
- D-265 (deviation, Rule 3): the first unit+integration run failed test/unit/realpathMockGate.test.ts because the new triage test imports scripts/revert-proof.ts, whose local `const vitest = [...]` binds a free vi name. Renamed to `vitestArgv` (962f3195, no behaviour change); the gate then reported 0 violations and the full re-run passed. No rail or harness file changed.
- D-266: AUD-ROOT-012 (WR-35, .env.example) has area `src`: slice ROOT's area is not one of the five areas, and the file configures src.
- D-267: the AUD-SCRIPTS-011 test drives the real validator with in-memory ProofFacts (the injected-facts interface its own self-tests use), not a git fixture; the self-test adds the same case on a real fixture repository.
