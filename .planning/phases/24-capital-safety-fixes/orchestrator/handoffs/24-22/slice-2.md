# 24-22 slice 2 hand-off (Tasks 3-4)

## Result

- Task 3: AUD-SCRIPTS-012 (WR-54) and AUD-SCRIPTS-017 (IN-55) fixed in scripts/check-knownbug-flips.ts.
- Task 4: AUD-SCRIPTS-015 (WR-57) fixed in scripts/check-commit-taxonomy.ts, and AUD-SCRIPTS-018 (IN-57) fixed in scripts/fork-capture.ts.
- **WR-57 fix SHA (for 24-29, T-24-12002): 5d6ce15f05a0c25ba148937045952533d7fd28db.**
- Each finding has a RED commit that recorded `set-triage --outcome confirmed`, a behavior commit with the fix and the fixedBug conversion, and a docs commit with `set-triage --outcome fixed`. `check.ts --stage triage` printed RESULT PASS stage=triage fail=0 pending=0 warn=0 after every set-triage.
- I did not run phase24 in this slice. Its fail count should now be 111 - 4 = 107. Slice 3 expects 103 after its own four fixes (SCRIPTS-013, -014, -016, -019).

## Commits

- 8177d183 test(24-22): AUD-SCRIPTS-012 RED, the flip gate reads FLIPS OK on a run Vitest marks failed
- 7cd5ee37 behavior(24-22): the flip gate fails a run Vitest marks failed that no failed test accounts for (Fixes: AUD-SCRIPTS-012)
- 66fb5386 docs(24-22): AUD-SCRIPTS-012 triage fixed (fix 7cd5ee37)
- 249ebbb3 test(24-22): AUD-SCRIPTS-017 RED, the flip gate's HEAD-only path reads a caller GIT_DIR
- 9839fa39 behavior(24-22): the flip gate reads this repository's HEAD message with the GIT_*-free environment (Fixes: AUD-SCRIPTS-017)
- 9009d8e5 docs(24-22): AUD-SCRIPTS-017 triage fixed (fix 9839fa39)
- fd701346 refactor(24-22): export the commit check's throwaway-repository Fixture for a railed triage child
- f07a085b test(24-22): AUD-SCRIPTS-015 RED, malformed or misplaced Ratifies lines are dropped silently
- 5d6ce15f behavior(24-22): the commit check reports every malformed or misplaced Ratifies line as ratification-invalid (Fixes: AUD-SCRIPTS-015)
- 604da6bb docs(24-22): AUD-SCRIPTS-015 triage fixed (fix 5d6ce15f)
- f9e80785 test(24-22): AUD-SCRIPTS-018 RED, captureV3RugTx classifies another pool when the named one is not burned
- a0540aec behavior(24-22): fork-capture refuses a v3-rug candidate whose named pool the transaction does not burn (Fixes: AUD-SCRIPTS-018)
- a1cf6051 docs(24-22): AUD-SCRIPTS-018 triage fixed (fix a0540aec)
- (this file) docs(24-22): slice 2 hand-off

## Findings fixed

- AUD-SCRIPTS-012 (WR-54), fix 7cd5ee37: classifyReport adds a `(report)` plain failure when the report says `success: false` or `numFailedTestSuites > 0` and no failed assertion or failed file explains it. In --head mode runRealpath now returns the wrapped run's exit status and output; the dot reporter was added next to json so Vitest's unhandled-errors banner gets printed. A non-zero status is a `(run)` plain failure in three cases: the banner appears, there is no exit status, or no failed test or file explains it. New export: `runExitFailure`. Self-test went from 11 to 14 cases, all PASS.
- AUD-SCRIPTS-017 (IN-55), fix 9839fa39: headBody calls `gitRun` (the GIT_*-free environment). A git failure is still a UsageError.
- AUD-SCRIPTS-015 (WR-57), fix 5d6ce15f: a new constant `RATIFIES_ANY_RE = /^\s*ratifies\s*:/i` is tested against every line of each judged commit and each merge in the range. The line becomes a `ratification-invalid` violation, with the line and the reason, when:
  - it is not exactly `Ratifies: <40 lower-case hex>`, or
  - it is on a non-behavior commit, or
  - it is on a merge.

  The original violation stays. The header was corrected. Self-test changes:
  - `24-20-a-ratifies-line-on-a-non-behavior-commit-is-ignored` is renamed `...-is-invalid` and now expects the violation.
  - New: `WR-57-a-short-sha-ratifies-line-is-invalid`, `WR-57-text-after-the-sha-is-invalid`, `WR-57-a-ratifier-on-a-side-line-not-descended-from-the-ratified-commit-is-invalid`, `WR-57-a-behavior-merge-carrying-ratifies-is-invalid`.
  - Result: 39/39 PASS. test/unit/commitTaxonomyGate.test.ts CASES were updated to match.

  Real history: `check-commit-taxonomy.ts` RESULT PASS, 0 violations. c2e0e19 is still RATIFIED by 4fd260b8, the only Ratifies line in the history.
- AUD-SCRIPTS-018 (IN-57), fix a0540aec: when `poolHint !== undefined` and the receipt burns no liquidity of that pool, captureV3RugTx throws `v3-rug: <tx> burns no liquidity of the named pool <pool>`. This happens before any pool read.

## Tests run

- test/realpath/triage/AUD-SCRIPTS-012, -017, -015, -018 (together, after the fixes): 4 files, 4 tests, 0 failed, 0 unhandled. Each one also ran alone as RED (the knownBug observed passed) and again after its conversion.
- `check-knownbug-flips.ts --self-test`: PASS 14/14. `check-commit-taxonomy.ts --self-test`: SELF-TEST PASS 39 of 39.
- Spot runs: test/unit/commitTaxonomyGate.test.ts 1/1; test/unit/forkCapture.test.ts 16/16; test/unit/rails/spawnSites.test.ts + sourceTextGate.test.ts + realpathMockGate.test.ts 22/22.
- unit+integration (once, end of slice, after a1cf6051): 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0.
- tsc root `--noEmit`: exit 0. check-realpath-mocks: 0 violations (228 files). check:commits on the real history: RESULT PASS (818 judged, 0 violations).

## New and converted test files

- New, converted to fixedBug in each fix commit: test/realpath/triage/AUD-SCRIPTS-012.test.ts, AUD-SCRIPTS-017.test.ts, AUD-SCRIPTS-015.test.ts, AUD-SCRIPTS-018.test.ts.
- New fixture: test/realpath/triage/fixtures/ratifiesFormsChild.ts (the railed child for AUD-SCRIPTS-015).
- Changed: test/unit/commitTaxonomyGate.test.ts (CASES: one rename, four added).

## What the next slice needs (Task 5)

- Remaining: SCRIPTS-013 (WR-55), SCRIPTS-014 (WR-56), SCRIPTS-016 (IN-54), SCRIPTS-019 (IN-58). None has a triage record yet; each RED commit records `set-triage --outcome confirmed`.
- A triage test may not start git or any process itself (test/unit/rails/spawnSites.test.ts). It can:
  - use a railed child through spawnRailedChild, with git called only from scripts/ code, or
  - write the git objects as plain files (as AUD-SCRIPTS-017 does).
- check-real-db-migration.ts and db-upgrade.ts: run `scripts/check-realpath-mocks.ts` once the test imports them. I did not touch them.
- phase24 at the plan's end: expect `RESULT FAIL stage=phase24 through=D fail=103` (slice 1's figure: 111 minus the plan's 8 SCRIPTS fixes).

## Decisions and deviations

- D-268: WR-54's literal fix would fail every named flip, because a flipped knownBug is a failed test: the report then has success false and failed suites, and Vitest exits 1. The literal fix is "fail on success false, on numFailedTestSuites > 0, or on a non-zero exit". So the `(report)` and exit-status failures fire only when no failed test or file explains them. The unhandled-errors banner always fails. The dot reporter prints that banner; Vitest 4.1.1's JSON report never carries unhandled errors (its `success` counts only failed suites and tests). --head mode itself was not run end to end, because D-120 excludes the full realpath suite. The exit rule is covered by the self-test cases on `runExitFailure`.
- D-269: the AUD-SCRIPTS-017 throwaway repository is written as plain loose git objects (empty tree, one commit, HEAD ref) because the test may not start git. Only the CLI under test runs git, inside a railed child that gets GIT_DIR through `inheritedEnv`.
- D-270 (deviation, Rule 3): the AUD-SCRIPTS-015 test needs a real history with merges and a side line. Building that with no git spawn from test/ required exporting check-commit-taxonomy's `Fixture` class (refactor fd701346, export only, `Pinned-by:` the 015 test). The railed child test/realpath/triage/fixtures/ratifiesFormsChild.ts uses it.
- D-271: Ratifies lines are checked on every merge in the range, not only merges whose own result changes the recordings: a Ratifies line on a clean merge is just as meaningless. The new violations go after the kept violations and before the existing ratification-invalid ones. The subject line is scanned too; no real subject starts with "ratifies".
- D-272: the AUD-SCRIPTS-015 claim includes the side-branch form, which was already reported before the fix (well-formed, not an ancestor). Its observed value is honestly `true`; the review listed it as an untested case, not as a dropped form.
- D-273: IN-57 tests `poolHint !== undefined`, not truthiness, so an empty hint is refused rather than ignored. Every caller passes either a validated address or nothing.
- No new findings. No rail or harness file changed.
