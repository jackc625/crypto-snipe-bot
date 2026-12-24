---
phase: 28-lint-zero-real-path-test-quality
plan: 43
subsystem: tooling
tags: [lint, no-unnecessary-condition, QUAL-01, TOOL-08, CI-01, lefthook, D-11, D-12]
status: complete
requires: [28-42]
provides:
  - lint at zero over src/, test/, scripts/ and dashboard/src (1055 files)
  - blocking lint report (exit 1 on any violation, exit 2 on an unsound run)
  - blocking CI step "Lint (QUAL-01, CI-01 part moved from Phase 31)"
  - lefthook pre-commit lint job on staged files
affects: [28-44, 28-45]
tech-stack:
  added: []
  patterns:
    - "scripts/ and test/ reuse src/infra/guardReads.ts (mayBeMissing, asUnknown, readNow) for a guard whose value the types do not show as missing"
    - "a flag set inside a callback is read through readNow(() => flag)"
    - "caught-error text: String((err as { message?: unknown } | null | undefined)?.message ?? err)"
key-files:
  created: []
  modified:
    - scripts/lint-report.ts
    - lefthook.yml
    - .github/workflows/test.yml
    - docs/DEVELOPMENT.md
    - scripts/check-signing-census.ts
    - scripts/check-realpath-mocks.ts
    - test/realpath/harness/chain.ts
    - test/realpath/harness/world.ts
    - test/rails/spawnRailedChild.ts
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md
decisions:
  - "28-43: scripts/ and test/ import src/infra/guardReads.ts instead of a twin; the fork config closure (test/fork/setup.ts) may not reach src/, so its teardown guard keeps a rule-named disable comment"
  - "28-43: lint-report exit codes: 1 = any lint error or warning (files listed with rule counts), 2 = unsound run (crash, config error, fatal, unknown file, empty folder, outside file); before, unsound was 1"
  - "28-43: fixedBug proof lines with a condition hit keep their text and carry a rule-named disable comment (6 lines in 5 files); check.ts --stage phase24 --through-wave D PASS"
metrics:
  duration: 41m
  completed: 2026-12-22
estimate:
  tokens: 100000
  tasks: 3
actuals:
  tokens: 53157
  tasks: 3
  commits: 6
plan_head_before: 4e439b0609e365338c5ef8602c474305efce940e
plan_head_after: 4fd7af5881570889cd524fe7191ff3ca44eff457
---

# Phase 28 Plan 43: Lint zero and blocking lint Summary

Lint is at zero across the four folders (1055 files, 0 errors, 0 warnings). The lint report and its CI step now block, and the lefthook pre-commit hook lints the staged files.

## What was done

- **Task 1 (tracer, `e6bc503b`):** scripts/ went from 128 problems (101 `no-unnecessary-condition`, 27 `restrict-template-expressions`) to 0. AST parent reads, spawnSync stdout/stderr and caught-error reads now go through `mayBeMissing`. Parsed-JSON shape checks go through `asUnknown` or a cast that admits null/undefined. `inTx` (set in a callback) is read through `readNow`. Index reads in template text go through `String()`, which gives the same text. Every gate refusal stays. The commit-taxonomy, signing-census and recordings-compared gate tests pass, as do the tests of every changed script.
- **Task 2 (`8ae4c2cd`):** test/ went from 207 problems (192 condition, 15 template) to 0 under the same rules. Callback flags (done, failed, running, settled, state, ...) are read through `readNow`. The six proof-line hits keep their text byte for byte and carry `// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fixedBug proof text: ...`. The Phase 25 deferred item "unused declarations in test files" is closed (AC-44).
- **Task 3 (`d3952ba4`, `e3f3ddff`, `ac5a2df8`, `4fd7af58`):** the lint report blocks. The CI step is renamed and its comment names what fails it. lefthook has the `lint` job from RESEARCH Pattern 6. DEVELOPMENT.md's hook, lint and CI lines are updated.

## npm run lint (final, once)

```
lint-report: files per folder:
lint-report:   src            257
lint-report:   test           709
lint-report:   scripts        36
lint-report:   dashboard/src  53
lint-report: total: 1055 files, 0 with problems, 0 errors, 0 warnings
lint-report: by rule (errors / warnings):
lint-report: PASS 0 errors, 0 warnings over 1055 files in the four folders
```
Exit 0. `grep -rn "eslint-disable" src` prints nothing. `grep -c "not blocking" scripts/lint-report.ts` = 0. `grep -c "continue-on-error" .github/workflows/test.yml` = 0.

## One-time demonstrations (throwaway branch `scratch-28-43-demo`, deleted; nothing committed to the phase branch)

- **AC-16:** a staged `scripts/zz-lint-demo.ts` holding `export const zzDemo: any = 1;` was refused: `lint › exit status 1 … scripts\zz-lint-demo.ts 1:22 error Unexpected any … @typescript-eslint/no-explicit-any`, then `✗ lint`. Nothing was committed.
- **AC-38 (violation):** with that file present, `npm run lint` exited 1 and printed `FAIL 1 errors and 0 warnings in 1 files (QUAL-01: lint must stay at zero)`, then `scripts/zz-lint-demo.ts: @typescript-eslint/no-explicit-any x1`.
- **AC-38 (nothing to lint):** with `dashboard/src/` added to the ESLint ignores for one run (eslint.config.mjs was then restored with `git checkout --`), `npm run lint` exited 2 and printed `FAIL ESLint exited 2 (a crash or a config error)`, with ESLint's own message: "all of the files matching the glob pattern "dashboard/src" are ignored".
- **AC-18:** a docs-only commit (`zz-docs-demo.md`) passed. Its hook output was `○ lint · no matching files`, `○ format · no matching files`, `✓ empty-files`.
- `npx --no-install lefthook validate` printed `all good`. Every real commit of this plan after `8ae4c2cd` ran the lint job; `8ae4c2cd` itself linted its 89 staged files and passed.

## D-12 removals and their proof

| Removed | Proof |
|---|---|
| `scripts/check-signing-census.ts` :850 and :1190, `else if (u.kind === 'other')` became `else` | `useOf()` (same file) returns only `call`, `arg`, `skip` and `other`, and the `.filter((u) => u.kind !== 'skip')` just above removes `skip` |
| `scripts/check-real-db-migration.ts` :1629, `report.legacy_mainnet_rows ?? 0` | set at :1593 in the same flow (a COUNT, or 0 when there is no trades table) |
| `scripts/check-real-db-migration.ts` :2081, second `buy_intents?.` | the `&&` operand before it (`r.tables.buy_intents?.post_rows === 0`) has already proved it defined |
| `scripts/revert-proof.ts` :1812, second `x.record?.` | the `&&` operand before it (`x.record?.fixCommits?.length === 2`) has already proved it defined |
| `test/realpath/exitAttemptKillPoints.test.ts` :609, `AUD-BUY-021` ×4, `AUD-TX-003` :232: the second `l.obj?.` | the `&&` operand before it (`l.obj?.op === …`) has already proved `l.obj` defined |
| `test/realpath/triage/AUD-EXIT-049.test.ts` :189, `cancel?.leg` | `must()` on the line above throws when it is missing |
| `test/unit/anti-rug/types.test.ts`: four `if (e.verdict === '<v>')` wrappers (the expectations now run unconditionally) | the object literal right above sets `verdict` to that value |

No money-path guard was added; this plan changes no `src/` file.

## Deviations from Plan

1. **[Rule 3 - Blocking] `restrict-template-expressions` hits.** Since the root `noUncheckedIndexedAccess` flip, 42 index reads in template text (27 in scripts/, 15 in test/) were reported. Lint zero needs them fixed, so each goes through `String()`, which gives the same text. Commits `e6bc503b` and `8ae4c2cd`.
2. **[Rule 3] One helper, no twin.** scripts/ and test/ import `src/infra/guardReads.ts`; adding a copy would give two places to keep in step. The exception is the fork config closure, which may not reach `src/` (test/unit/rails/forkShellOnly.test.ts AC-17 failed once when `test/fork/setup.ts` imported it). That file's teardown guard keeps a rule-named disable comment instead. `test/realpath/triage/fixtures/scriptsStatic.ts` `enclosingFn` also keeps a rule-named comment: its return type names the node the loop stops at, and a truthful type would change that signature.
3. **[Rule 2] lint-report exit codes.** Exit 1 now means any lint error or warning, and the files are listed with their rule counts. Exit 2 means an unsound run (before, that was exit 1). The `--out` baseline is still written for any sound run.
4. **[Rule 3] Workflow comment.** The AC-38 check `grep -c continue-on-error = 0` read 1 because of a 28-14 comment on the fake-ban step ("no continue-on-error"). The comment now reads "no error-tolerance key" (`4fd7af58`). No key was ever present.
5. **Tracer gate:** Task 1's `<verify>` ran once after the change and passed. It was not run again: CLAUDE.md forbids repeated runs.

## Checks run (each once)

- Task 1: `npm run typecheck` 0; ESLint scripts/ 0 problems. Unit tests (11 files, 83 tests): commitTaxonomyGate, signingCensusGate, recordingsComparedGate, realpathMockGate, checkEmptyFiles, forkCapture, forkResultsExtract, forkHarnessGuards, env/entryEnvFirst, sourceTextGate, rails/verifyProdRedact. Integration tests (3 files, 18 tests): backupState, dbUpgrade, processLock. Realpath tests (12 files, 44 tests): the AUD-SCRIPTS triage tests and migrations.golden. All passed.
- Task 2: `npm run typecheck` 0; ESLint over src, test, scripts and dashboard/src 0 problems. Unit: 28 files passed once and forkShellOnly failed once (deviation 2); after the fix, forkShellOnly alone ran once and passed 10/10. Integration: 2 files, 15 tests. Realpath: 64 files, 511 tests (every changed realpath test, the harness's own tests, and the triage tests that start the changed fixtures). `npm run check:realpath-mocks`: 0 violations, 0 PENDING. `check.ts --stage phase24 --through-wave D`: `RESULT PASS fail=0 pending=0 warn=0`.
- Task 3: `npm run typecheck` 0; ESLint on lint-report.ts 0; entryEnvFirst 6/6; `lefthook validate` all good; `npm run lint` exit 0 (above).
- The fork suite was not run (operator only).

## Findings

None. No S0 to S4 finding came up, and no rail changed: the edits to spawnRailedChild, importProbe, duplicateLoadProbe and ledgerRun keep every refusal as it was, and the rails unit tests passed.

## Self-Check: PASSED

- FOUND: scripts/lint-report.ts, lefthook.yml (contains eslint.js), .github/workflows/test.yml (contains "Lint (QUAL-01"), docs/DEVELOPMENT.md
- FOUND commits: e6bc503b, 8ae4c2cd, d3952ba4, e3f3ddff, ac5a2df8, 4fd7af58
