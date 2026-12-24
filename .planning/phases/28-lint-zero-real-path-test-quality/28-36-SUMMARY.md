---
phase: 28-lint-zero-real-path-test-quality
plan: 36
subsystem: tooling
tags: [eslint, typescript, noUncheckedIndexedAccess, scripts, operator-scripts]
status: complete
requires:
  - phase: 28-35
    provides: the gate and tooling scripts lint- and index-clean; scripts/lib/must.ts
provides:
  - The operator scripts and the two kept old scripts (revert-proof.ts, check-knownbug-flips.ts) lint-clean apart from no-unnecessary-condition and index-clean under --noUncheckedIndexedAccess
  - All of scripts/ at 0 ESLint problems (cond rule aside) and 0 index-access errors
affects: [28-43, 28-45]
actuals:
  tokens: 28900
  tasks: 3
  commits: 12
plan_head_before: 0f3c0247c0ab4bdb2acc57365e0befdd68731fc3
plan_head_after: 1bb33b3da6a64367fe1a44469e38af59340855e0
tech-stack:
  added: []
  patterns:
    - "Untrusted JSON (Vitest reports, proof records, Etherscan replies) is read as unknown through small helpers (field, asArray, jsonText/reportText) or a declared reply shape, never any"
    - "ethers contract calls in operator scripts go through getFunction(name) (what the proxy property resolves to); reads are checked as bigint before any signing; sends use .send for a typed ContractTransactionResponse"
key-files:
  created: []
  modified:
    - scripts/pause.ts
    - scripts/resume.ts
    - scripts/preflight.ts
    - scripts/telegram-login.ts
    - scripts/db-init.ts
    - scripts/db-upgrade.ts
    - scripts/backup-state.ts
    - scripts/forensic-db.ts
    - scripts/deliberate-buy.ts
    - scripts/recover-sell-ladys.ts
    - scripts/audit-honeypot-checker.ts
    - scripts/check-knownbug-flips.ts
    - scripts/check-realpath-mocks.ts
    - scripts/revert-proof.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-OLD-SCRIPTS.md
key-decisions:
  - "Only revert-proof.ts and check-knownbug-flips.ts are in scope among the ten old-script candidates; the other six were deleted in 28-03 per the operator's answer"
  - "validateProofRecord, classifyRun and RunResult.report take unknown instead of any; every caller's argument still fits and check.ts/set-triage.ts/d120.ts compile unchanged"
  - "check-realpath-mocks.ts's last index-access error fixed here (Rule 3) because Task 3 requires zero under scripts/"
requirements-completed: [QUAL-01, QUAL-07]
duration: about 75 minutes
completed: 2026-12-22
---

# Phase 28 Plan 36: Operator and kept old scripts lint and index Summary

**The operator scripts (pause, resume, preflight, telegram-login, database, backup, forensic, signing and audit scripts) and the two kept old scripts (revert-proof.ts, check-knownbug-flips.ts) are lint-clean apart from no-unnecessary-condition and index-clean; all of scripts/ now reports 0 ESLint problems (cond rule aside) and 0 index-access errors.**

## Performance

- Duration: about 75 minutes
- Completed: 2026-12-22
- Tasks: 3 (12 commits)
- Files modified: 14 scripts and 28-OLD-SCRIPTS.md

## Accomplishments

- Task 1 (tracer): pause, resume, preflight and telegram-login are clean. Its one verify run served as the tracer gate (no second run, per CLAUDE.md) and passed: typecheck, preflightKeys (6), pauseCli and preflightCli (17), ESLint 0.
- Task 2: db-init, db-upgrade, backup-state, forensic-db, deliberate-buy, recover-sell-ladys and audit-honeypot-checker are clean, one commit per script.
- Task 3: check-knownbug-flips.ts and revert-proof.ts meet R1 (28-OLD-SCRIPTS.md marks both "R1 met" with their commits). The last index error under scripts/ (check-realpath-mocks.ts) is fixed. ESLint over all of scripts/ with the cond rule off: exit 0. Flagged tsc: 0 errors under scripts/.
- Problem counts for this plan's files: 451 ESLint problems (cond rule aside) and 133 index-access errors before, 0 and 0 after (plus the 1 index error in check-realpath-mocks.ts, now 0).

## Task Commits

1. `25df6a4b` lint(28-36): pause, resume, preflight, telegram-login
2. `021aee72` lint(28-36): db-init
3. `21d0ebec` lint(28-36): db-upgrade
4. `53376ab9` lint(28-36): backup-state
5. `2c913ada` lint(28-36): forensic-db
6. `0d33da21` lint(28-36): deliberate-buy
7. `329ed4de` lint(28-36): recover-sell-ladys
8. `5f5cc1f2` lint(28-36): audit-honeypot-checker
9. `39cdc2ba` lint(28-36): check-knownbug-flips
10. `32823eb2` lint(28-36): check-realpath-mocks
11. `6d9dedb9` lint(28-36): revert-proof
12. `1bb33b3d` docs(28-36): kept old scripts marked R1 met

## Edits near sign and send (T-28-50)

- `scripts/recover-sell-ladys.ts` (signs a mainnet sell): `token.decimals()`, `balanceOf`, `allowance` and `router.getAmountsOut` now go through `getFunction(name)(...)`, which is what the contract's proxy property resolves to in ethers 6.17 (`contract.js` line 630), and a view function's call is its `staticCall`, so the RPC calls are the same. Each read is checked as a bigint by `bigintRead` before the approve or the swap; ethers decodes every uint as a bigint, so the check never fires on a real reply. Before, a missing `getAmountsOut()[1]` threw a TypeError before signing; it now throws a named Error at the same point. `approve` and `swapExactTokensForETHSupportingFeeOnTransferTokens` go through `getFunction(name).send(...)`: the method dispatches a non-view function to that same `send` (`contract.js` lines 253-256), and `.send` returns a typed `ContractTransactionResponse`. Arguments, order, slippage floor, chain check and approval condition are unchanged.
- `scripts/deliberate-buy.ts` (a thin launcher; it signs nothing): the three arguments read through `must()` after the existing length check. The spawned command line is unchanged.
- `scripts/db-upgrade.ts` and `scripts/backup-state.ts`: the backup folder, the sha256 sidecar line, the archive top folder and argv reads go through `must()` after the checks that already guarantee them. Lock, backup and write order are unchanged.
- No `withNonceLock` scope is touched (no signing call in src/ changed).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] check-realpath-mocks.ts index error**
- Found during: Task 3
- Issue: `importSpecifiers` read `node.arguments[0]` twice; the one index-access error left under scripts/, and Task 3's verify requires zero.
- Fix: read the first argument once and check that it is defined (it is the last `else if`, so no other branch changes). The self-test (27/27) and realpathMockGate.test.ts (11) pass.
- Commit: `32823eb2`

### Gate and checker behavior on malformed input (reported to the orchestrator)

None of these changes a verdict on input the tools actually receive:
- `db-upgrade.ts`: the refusal code is the error's string or number `code`, else `DB_UPGRADE_REFUSED`. Before, `String()` of any value was printed, so an object code printed `[object Object]`. It still refuses with exit 1. `assertDbOpenable` throws only string codes.
- `check-knownbug-flips.ts` `classifyReport`: a failed test with no `fullName` whose `ancestorTitles` is set but is not an array is now refused (UsageError, exit 2). Before, a string was spread into characters and any other value crashed (exit 2). Vitest always writes an array.
- `revert-proof.ts` `--classify-check`: a null assertion entry now reads `undefined=undefined` (CLASSIFY MISMATCH, exit 1) instead of crashing (exit 2). Both fail.
- Every `must()` guards a read whose presence a preceding length, regex or bounds check already ensures. It throws an Error naming the missing value and never substitutes a default.

### Suppressions (outside src/, each names its rule and reason)

- `scripts/forensic-db.ts` `normCell`: `@typescript-eslint/no-base-to-string`. better-sqlite3 returns only null, number, bigint, string or Buffer, so the last-resort `String(v)` keeps its old text.
- `scripts/revert-proof.ts` `inCheckout`: `@typescript-eslint/only-throw-error`. It rethrows the caught value unchanged, and the CLI reports it as a crash.

## Checks Run (each once)

- `npm run typecheck`: pass, once before each commit group.
- ESLint, cond rule off, on each task's files, then on all of scripts/: 0 problems.
- Flagged `tsc --noUncheckedIndexedAccess`: once after Task 2 and once after Task 3 over scripts/. Result: 0 errors.
- Task 1: preflightKeys.test.ts 6/6, pauseCli.test.ts and preflightCli.test.ts 17/17.
- Task 2: dbInit, dbUpgrade and backupState tests 17/17 (backupState runs `backup-state.ts --self-check`). `forensic-db.ts --self-test`: SELF-TEST OK (31 checks), on temporary fixtures only.
- Task 3: `check-knownbug-flips.ts --self-test` 14/14. AUD-SCRIPTS-012 and -017: 2/2. `check-realpath-mocks.ts --self-test` 27/27. realpathMockGate.test.ts 11/11. `revert-proof.ts --self-test` 54/54. AUD-SCRIPTS-011: 1/1. `check.ts --self-test` 153/153. `check.ts --stage triage`: PASS.
- entryEnvFirst.test.ts 6/6, run once because the scripts gained a `./lib/must.ts` import.
- No operator script that signs, sends or reads data/ or .env was run. audit-honeypot-checker, recover-sell-ladys, deliberate-buy and telegram-login were only linted and type-checked.

## Findings

None. No S0-S4 finding.

## Issues Encountered

None.

## Next Phase Readiness

scripts/ is ready for the no-unnecessary-condition pass after the root flip (28-43) and for the W3 gate (28-45).

## Self-Check: PASSED

- All 14 modified scripts and 28-OLD-SCRIPTS.md exist, and all 12 commits are ancestors of HEAD (checked before this file was committed).
