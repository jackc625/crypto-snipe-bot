# 24-29 slice 1 hand-off (register truth done; gate run D FAILED at phase24; stopped before the R9)

Executor: sequential, main working tree, Node 22.16.0. Base 91c896aa (the orchestrator's slice 1 notes). The slice stopped after gate run D, as the card says for a gate failure: the cause is found and registered, nothing is fixed, the gate was not re-run. The final R9, the R10 rehearsal and the operator's line were NOT done, so no Task 2 checkpoint is returned.

## Commits (91c896aa..)

- 96bcd30d docs(24-29): AUD-ANTIRUG-007 recorded as a duplicate of AUD-ANTIRUG-035, closed by its fix 0f8c7d91
- 121303cb docs(24-29): AUD-BUY-037 says what AUD-BUY-057 changed (attempts is now the signed count; the fixed message, stats pointer and remediation remain)
- 5921e790 docs(24-29): register AUD-TESTI-044, the eight 24-28 findings are missing from the Phase 24 population additions, so gate run D fails phase24 (fail=12)
- this hand-off: docs(24-29)

## Findings

- Fixed: none (this plan fixes nothing).
- Register truth: AUD-ANTIRUG-007 now `duplicate_of: AUD-ANTIRUG-035`, triage outcome duplicate (phase 24) with three evidence entries at 91c896aa (one poller per chain and health from the polls, both 0f8c7d91; the tick in-flight guard from AUD-ANTIRUG-018's fix 9bdfda16). Status stays confirmed by design: check.ts closes a duplicate through its closed canonical (rule 2, AC-18). AUD-BUY-037: two evidence entries (src/bot.ts:1091-1117 and the riskAndFees.test.ts:353-372 sentinel at 91c896aa) and one recommendation sentence saying AUD-BUY-057 fixed the attempt count and what stays open (message text, stats pointer, remediation). Status, severity, title unchanged.
- Other relay items checked for register truth: the IN-14 alert flood is AUD-EXIT-047 (fixed); AUD-TX-050/-051 were re-run at the default watchdog in 24-27 (dispatch true). No other item makes the register untruthful.
- New: AUD-TESTI-044 (S4, capital none, my grade; confirmed, not fixed). See the cause below.
- check.ts --stage triage after each register commit: RESULT PASS stage=triage fail=0 pending=0 warn=0.

## Gate run D (HEAD 121303cb; out $TEMP/gate-24-29, log $TEMP/gate-24-29.log; nothing else of mine running)

Summary lines, copied:

```
node v22.16.0  HEAD 121303cb  wave D  out /tmp/gate-24-29
  ok   tsc tsconfig.json
  ok   tsc tsconfig.bot.json
  ok   tsc dashboard/tsconfig.json
  ok   full railed suite
  wall 536s
 Test Files  441 passed (441)
      Tests  2526 passed (2526)
verify-prod-untouched: verdict: untouched | run vpu-20261205T064620-1232-72058f | child exit 0 | manifest: equal | ledger: ok | report: ok (2526 passed, 0 failed, 0 skipped, 0 todo)
  ok   check-recordings-compared --run-log          (RESULT PASS (tracked 158, compared 158))
  ok   check-realpath-mocks
  ok   check-vi-mock-paths
  ok   check-signing-census
  ok   red-proof-conversions --check-manifest
  ok   check-commit-taxonomy                        (RATIFIED 53de0b6b965b by 5d8be6e97dbd (AUD-EXIT-033); 0 violation(s))
  ok   check.ts --stage triage                      (RESULT PASS stage=triage fail=0 pending=0 warn=0)
  FAIL check.ts --stage phase24 --through-wave D (exit 1)
RESULT FAIL stage=phase24 through=D fail=12 pending=0 warn=0
  ok   clean (src, scripts, dashboard)
write-gate-result: wrote ...\gate-24-29\GATE-RESULT.json wave D head 121303c verdict fail tests 2526/2526 ledger vpu-20261205T064620-1232-72058f
GATE_FAIL=1
```

Suite per project (from vitest.json): unit 129 files 1231 tests, integration 36 files 284 tests, realpath 276 files 1011 tests; 0 failed, 0 unhandled errors (no "Unhandled Error/Rejection" block in the log).

The 12 FAIL lines (each "fixedBug(<ID>) cites no Phase 24 population or addition entry"):
AUD-API-032.test.ts line 106; AUD-API-033.test.ts lines 94, 109; AUD-DASH-028.test.ts line 51; AUD-TESTI-039.test.ts line 77; AUD-TESTI-040.test.ts line 101; AUD-TESTI-041.test.ts line 69; AUD-TESTI-042.test.ts lines 82, 92, 102, 112; AUD-TESTI-043.test.ts line 56 (all under test/realpath/triage/).

### Cause, in plain words

Plan 24-28 found eight new bugs (AUD-API-032, AUD-API-033, AUD-DASH-028, AUD-TESTI-039 to -043, all registered 2026-11-23), fixed them and marked their tests as fixed. The phase24 check only accepts a "fixed" test claim for a finding listed in the Phase 24 list (.planning/audit/inputs/phase24-population.json: the frozen ids plus the `additions` rows). 24-25, 24-26 and 24-27 added a row for each finding they registered; 24-28 added none, and its eight findings also have no card (od_ref null). The orchestrator's post-24-28 check ran --stage triage, which does not apply this rule, so it first showed here. Nothing in the bot's code or tests is wrong: all 2526 tests pass and data/ is untouched. It is a missing bookkeeping step, but the gate cannot pass and SEAL-24b cannot be made until it is fixed. My register edits are not involved (AUD-ANTIRUG-007 is cited by no fixedBug call; the population file was last changed by 26ae5dd8 in 24-27).

What a fix needs (orchestrator decision; not done here): one additions row per ID ({id, ruling, card, wave "D", severity}); check.ts rule 8 (check.ts:1589) requires each row to cite a Phase 24 ruling and a decided Phase 24 card that lists the ID, so each finding also needs its od_ref and the card's findings entry (the 24-27 example is 3898f760 for AUD-ANTIRUG-038). Then gate run D again.

## Not done in this slice (the next executor's work after the fix)

- Gate run D again, needing GATE_FAIL=0 and `RESULT PASS stage=phase24 through=D fail=0`.
- The final R9: Task 1's second automated line exactly (expect verdict untouched, result pass, pre_user_version 7), committing r9/24-29-final-7-to-current.json as docs(24-29). CURRENT_SCHEMA_VERSION is 18.
- The R10 rehearsal, the way 24-21 Task 4 ran it (24-21-PLAN.md line 229; be06234b): `scripts/verify-prod-untouched.ts --manifest <24-BASELINE.json manifest> -- node node_modules/ts-node/dist/bin.js scripts/check-real-db-migration.ts --preflight-rehearsal --out <a new r9 report>`. Expect result pass, userVersion 7, a pending note "7 → 18", copyUnchanged true, secretValuesSeen 0, preflightExit 1 (expected: the railed child has no network; see 24-R10-PREFLIGHT.json rehearsal.preflightExit_cause).
- The operator's one line in 24-R10-PREFLIGHT.json `command` form (backup-state.ts to /c/Users/jackc/crypto-snipe-bot-backups, then verify-prod-untouched --manifest <baseline> -- npm run preflight) and the Task 2 checkpoint with the boot-refusing settings list from the slice 1 notes.

## Decisions

- D-572: AUD-ANTIRUG-007 is closed with the register's form for a finding closed by another finding's fix, `duplicate_of` a closed canonical (set-triage --outcome duplicate --duplicate-of AUD-ANTIRUG-035), because set-triage refuses --fix-commit 0f8c7d91 for it (that commit carries only "Fixes: AUD-ANTIRUG-035"). Precedents: check.ts rule 2 (AC-18) and AUD-TESTQ-002.
- D-573: AUD-BUY-037's change is recorded as appended evidence plus one recommendation sentence (the AUD-BUY-041 / AUD-EXIT-028 precedent of later-plan notes on an open entry), written through lib.ts toJson/writeAtomic so the layout stays canonical; title kept (it describes the finding at its audited SHA).
- D-574: AUD-TESTI-044 graded S4, capital none; class C19 follows the TESTI test-hygiene precedent of AUD-TESTI-039 to -043 (no AUDIT-03 class names a register gap).
- D-575: stopped after the gate failure as the card directs ("return with the cause"); the final R9, the R10 rehearsal and the operator's line were not run, so no Task 2 checkpoint is returned from this slice.

## Deviations

- The slice ends before Task 1's R9 and Task 2's first half (the gate failure; D-575). Nothing else.

## Test files

- New: none. Converted: none. Tests run: only the gate's full railed suite (441 files, 2526 tests, 0 failed, 0 unhandled).

## For slice 2 (Task 3 and the SUMMARY)

- Register: AUD-ANTIRUG-007 (duplicate of 035), AUD-BUY-037 (partial-change note) and AUD-TESTI-044 (new, S4) are this slice's register changes; Task 3's documents should count AUD-TESTI-044 and say how it was resolved.
- The gate summary lines above are from a FAILED run; Task 3 and the SUMMARY need the summary lines of the passing re-run, the R9 lines and the rehearsal result from whoever runs them.
- No background run of mine is left going. Nothing staged; the operator's uncommitted .planning/config.json, .planning/state.json and .planning/intel/API-SURFACE.md are untouched.
