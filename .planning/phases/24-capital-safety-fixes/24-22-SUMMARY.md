---
phase: 24-capital-safety-fixes
plan: 22
subsystem: audit
tags: [gap-closure, wave-d, gate-tools, r9, db-upgrade, flip-gate, commit-taxonomy, fork-capture, d-120]
requires:
  - phase: 24-capital-safety-fixes
    provides: the Phase 24 code review (24-REVIEW.md) gap findings and the outline rulings D-254..D-259
provides:
  - 112 gap findings registered (card OD-75 plus 111 on decided cards, six S1 escalations)
  - the nine G7 gate-tool findings fixed (AUD-SCRIPTS-011..019)
  - src/utils/dbUpgrade.ts runUpgradeTransaction, the one upgrade sequence db:upgrade and R9 both run
  - R9 content-hash rule over undeclared tables (R9_TABLES_CHANGED_BY) and a pid-aware work-folder sweep
affects: [24-23, 24-24, 24-25, 24-26, 24-27, 24-28, 24-29]
actuals:
  tokens: 23600    # chars/4 over the added lines under scripts/, src/ and test/; the 112 registration files are excluded
  tasks: 5
  commits: 35      # MEASURED: git rev-list --count daede90c..5e9d8a95 (includes two orchestrator docs(24) note commits; the hand-off and this SUMMARY's commit follow)
plan_head_before: daede90c4693155bfda83522fd21d9dc425c9204
plan_head_after: 5e9d8a95fe5fe1c0594b1d88df7badc9624a9724
tech-stack:
  added: []
  patterns:
    - "One exported upgrade function (runUpgradeTransaction) that both the operator script and its real-copy proof run"
    - "R9 judges every pre-existing table by content hash unless a version in the range declares it changes"
key-files:
  created:
    - src/utils/dbUpgrade.ts
    - test/realpath/triage/AUD-SCRIPTS-011.test.ts
    - test/realpath/triage/AUD-SCRIPTS-012.test.ts
    - test/realpath/triage/AUD-SCRIPTS-013.test.ts
    - test/realpath/triage/AUD-SCRIPTS-014.test.ts
    - test/realpath/triage/AUD-SCRIPTS-015.test.ts
    - test/realpath/triage/AUD-SCRIPTS-016.test.ts
    - test/realpath/triage/AUD-SCRIPTS-017.test.ts
    - test/realpath/triage/AUD-SCRIPTS-018.test.ts
    - test/realpath/triage/AUD-SCRIPTS-019.test.ts
    - test/realpath/triage/fixtures/ratifiesFormsChild.ts
  modified:
    - scripts/revert-proof.ts
    - scripts/check-knownbug-flips.ts
    - scripts/check-commit-taxonomy.ts
    - scripts/fork-capture.ts
    - scripts/check-real-db-migration.ts
    - scripts/db-upgrade.ts
    - test/unit/commitTaxonomyGate.test.ts
    - .planning/audit/findings/ (112 registered; AUD-SCRIPTS-011..019 triage fixed)
key-decisions:
  - "D-261..D-267 (slice 1): grading rule, OD-75 capital false, six drifted review refs, registration wording, vitest-name rename, ROOT-012 area, in-memory facts for SCRIPTS-011"
  - "D-268..D-273 (slice 2): WR-54 shaped so named flips still pass, loose-object git repo, Fixture export, Ratifies on every merge, side-branch claim honest, poolHint !== undefined"
  - "D-274..D-285 (slice 3): exact 'mainnet' fold in a rolled-back transaction, read-only .bak for IN-54, version check on current, full-sequence idempotence pass, R9_TABLES_CHANGED_BY, ESRCH-only sweep"
requirements-completed: [CAP-17]
duration: 2026-11-20 (three sliced executors)
completed: 2026-11-20
status: complete
---

# Phase 24 Plan 22: Gap register and the G7 gate-tool fixes Summary

**All 112 Phase 24 review gap findings are registered. The nine gate-tool findings are fixed, each with a failing real-path test first. R9 now runs db:upgrade's own transaction, including the 'mainnet' rewrite, holds every undeclared table to its content hash, and no longer deletes a concurrent run's work folder.**

## Findings fixed

| Finding | Review | Fix commit | What changed |
|---------|--------|-----------|--------------|
| AUD-SCRIPTS-011 | CR-18 | c9299443 | A finding proof record with no fix commit or no full-SHA provedAt is invalid |
| AUD-SCRIPTS-012 | WR-54 | 7cd5ee37 | The flip gate fails a run Vitest marks failed when no failed test explains it |
| AUD-SCRIPTS-017 | IN-55 | 9839fa39 | The flip gate reads HEAD with the GIT_*-free environment |
| AUD-SCRIPTS-015 | WR-57 | 5d6ce15f05a0c25ba148937045952533d7fd28db | Every malformed or misplaced Ratifies line is reported as ratification-invalid |
| AUD-SCRIPTS-018 | IN-57 | a0540aec | fork-capture refuses a v3-rug candidate whose named pool is not burned |
| AUD-SCRIPTS-014 | WR-56 | a34cc6e6 | R9 and db:upgrade both run runUpgradeTransaction; R9 folds 'mainnet' into 'eth' |
| AUD-SCRIPTS-016 | IN-54 | 0daac71f | A failed post-commit JSON rename warns and exits 0 |
| AUD-SCRIPTS-013 | WR-55 | e8a9111d | Undeclared tables keep their hash on any range; entry 9 counts on any range through 9 |
| AUD-SCRIPTS-019 | IN-58 | 3125bea6 | The sweep removes a work folder only when its pid is no longer a process |

WR-57's fix SHA for 24-29 (T-24-12002): **5d6ce15f05a0c25ba148937045952533d7fd28db**.

## Registration

- 112 IDs in total: AUD-SCRIPTS-011 on the new card OD-75 (gate tools, decided on D-120), plus 111 more on 37 decided cards (wave D additions).
- Grades: 25 S1, 40 S2, 43 S3, 4 S4. No S0.
- Six S1 escalations: ESC-ANTIRUG-06, ESC-TX-03, ESC-BUY-06, ESC-DB-02, ESC-EXIT-02 and ESC-API-02.
- IN-31 is held as AUD-DB-039 for 24-23.
- `check.ts --stage triage`: RESULT PASS fail=0.
- `check.ts --stage phase24` at the plan's end: `RESULT FAIL stage=phase24 through=D fail=103 pending=0 warn=0`. That is exactly 111 minus the 8 SCRIPTS fixes after registration. The 103 belong to plans 24-23..24-28.

## Decisions

- D-261: grades follow the heading, the Issue text and the reach column: CRs on a reachable money path are S1; gate tools are S2 when they can pass wrongly and S3 when fail-closed.
- D-262: OD-75 has `capital: false`, because the gate tools sign nothing and never touch a runtime path.
- D-263: six File: refs in 24-REVIEW.md had drifted. Their evidence cites the real site; the note says what the review cited.
- D-264: `sibling_sites_checked` says plainly that sites were not searched again at registration.
- D-265: renamed revert-proof's `vitest` local to `vitestArgv` so the real-path mock gate accepts the module.
- D-266: AUD-ROOT-012 (.env.example) has area `src`.
- D-267: the AUD-SCRIPTS-011 test drives the real validator with in-memory ProofFacts.
- D-268: WR-54's literal fix would fail every named flip, so the report and exit-status failures fire only when no failed test or file explains them.
- D-269: the AUD-SCRIPTS-017 throwaway repo is written as loose git objects, because a test may not start git.
- D-270: exported check-commit-taxonomy's `Fixture` for a railed triage child (refactor fd701346).
- D-271: Ratifies lines are checked on every merge in the range.
- D-272: the AUD-SCRIPTS-015 side-branch form already reported before the fix, so it is recorded honestly as such.
- D-273: IN-57 tests `poolHint !== undefined`, so an empty hint is refused.
- D-274: R9's 'mainnet' fold applies the upgrade's own rewrite in a rolled-back transaction. It is exact for partial-sell matching and loss joins.
- D-275: AUD-SCRIPTS-016 makes the rename fail with a read-only .bak (Windows EPERM), because a .bak directory fails the backup first.
- D-276: runUpgradeTransaction checks user_version against `current`. R9 keeps its own expect-version failure.
- D-277: R9's idempotence pass reruns the whole upgrade transaction.
- D-278: R9 runs the legacy step in the work folder, and any import fails R9.
- D-279: the 'mainnet' rewrite runs after the version 11 link step. A mixed-chain pair would stay unlinked, but no database can hold one, and the real copy has 0 'mainnet' rows. Not registered.
- D-280: R9_TABLES_CHANGED_BY lists created tables too. The legacy step declares trades only when it changed rows.
- D-281: entry 9's native-unit exposure and loss checks stay limited to a run whose last step is 9. Its status counts run on any range through 9.
- D-282: ran migrations.golden.test.ts once (29/29), because it imports R9_ASSERTIONS.
- D-283: the sweep treats only ESRCH as a finished run. The self-test leftover uses pid 2147483646, which is never a process.
- D-284: the root-pin guard ran before every write and every commit, always PIN OK.
- D-285: AUD-SCRIPTS-016 reuses the integration tempRepo and dbUpgradeChild fixtures, unchanged.

## Deviations from Plan

- D-263 (registration): six review line refs were wrong at 1fc79b69. Each was registered at its real site.
- D-265 (Rule 3): renamed the vitest argv local (962f3195) so the mock gate accepts revert-proof.ts.
- D-268: WR-54 was shaped so that named flips still pass.
- D-270 (Rule 3): added the Fixture export (fd701346) for the AUD-SCRIPTS-015 railed child.
- D-275 (Rule 3): IN-54's failure trigger is a read-only .bak instead of the plan's directory, which cannot reach the rename.

## Tests

- Nine triage files are new, and each was converted to fixedBug in its fix commit. Each ran RED first, with the knownBug observed passing.
- Slice 3 end: the four Task 5 files gave 5/5. `check-real-db-migration.ts --self-test` gave 25/25.
- unit+integration: 166 files, 1521 tests, 0 failed, 0 unhandled. tsc root and bot: exit 0. check-realpath-mocks: 0 violations. check:commits: RESULT PASS.
- Not run, under D-120: revert proofs, the flip gate, the full realpath suite, and the real-copy R9 (24-23's tracer and 24-29 run it).

## User Setup Required

None.

## Next

24-23: the DB findings. Its real-copy R9 now runs db:upgrade's transaction and the content-hash rule. In 24-21's real run every undeclared table kept its hash, so the real copy should still pass. STATE.md and ROADMAP.md are left to 24-29 (D-120).

## Self-Check: PASSED

- src/utils/dbUpgrade.ts and the nine triage files exist.
- The fix commits c9299443, 7cd5ee37, 9839fa39, 5d6ce15f, a0540aec, a34cc6e6, 0daac71f, e8a9111d and 3125bea6 are ancestors of HEAD.
