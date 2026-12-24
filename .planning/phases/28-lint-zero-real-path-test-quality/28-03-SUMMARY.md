---
phase: 28-lint-zero-real-path-test-quality
plan: 03
subsystem: scripts
tags: [cleanup, scripts, register, AC-40, TEST-07]
status: complete
requires: [28-02]
provides:
  - eight finished one-time scripts deleted with every reference outside .planning/
  - register notes naming f71004cc for records that cited a deleted script
  - 28-PRUNE-LIST.md (start counts, deleted-cases table, tally)
affects: [28-36]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
  modified:
    - scripts/lib/requireNodeFloor.ts
    - test/unit/env/entryEnvFirst.test.ts
    - eslint.config.mjs
    - test/helpers/sourceGraph.ts
    - test/integration/anti-rug/botWiring.test.ts
    - test/unit/mainEntry.test.ts
    - .planning/audit/tools/betterleaks/fixture-check.ts
    - .planning/audit/process-notes/PN-002.json
    - .planning/audit/findings/AUD-REAUDIT-002.json
    - .planning/audit/findings/AUD-SECRET-003.json
    - .planning/audit/findings/AUD-TX-014.json
    - .planning/audit/findings/AUD-EXIT-014.json
    - .planning/audit/inputs/rails-test-edits.json
    - .planning/audit/ledger/SCRIPTS.json
    - .planning/phases/28-lint-zero-real-path-test-quality/28-OLD-SCRIPTS.md
    - .planning/STATE.md
decisions:
  - "Hash-pinned register inputs (inputs/nac01-backup-scan.json, betterleaks/FIXTURES.json) keep their nac01 mention unedited; a note would break the SHA-256 pins held by ESC-SECRET-01 and the phase scans"
  - "A deleted post-base script's ledger row is removed (check.ts refuses a row for a path at neither audit_base_sha nor HEAD), as Phase 27 did for its deleted files"
metrics:
  duration: 12min
  completed: 2026-12-21
estimate:
  tokens: 60000
  tasks: 2
actuals:
  tokens: 86800
  tasks: 2
  commits: 6
plan_head_before: 3952858bb0b764ca994caaa1ffa9ee897d5b7193
plan_head_after: cb8d0bea3988a6b60d26802f4e5c8da41c8ca5b1
---

# Phase 28 Plan 03: Old-scripts deletions (AC-40) Summary

The operator's answer `proposed-plus-red-proof` is carried out: eight finished one-time scripts (6,206 lines, 484 lint errors) are deleted with every reference outside `.planning/`, the register records that cited them name `f71004cc` as the commit where they can still be read, and `revert-proof.ts` and `check-knownbug-flips.ts` stay for R1 lint work in 28-36.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | `e356fad6` | chore(28-03): delete move-module.ts and check-restructure-commit.ts (operator, AC-40) |
| 2 | `c8695160` | chore(28-03): delete triage-report.ts (operator, AC-40) |
| 2 | `e50c659f` | chore(28-03): delete nac01-exact-value-check.ts (operator, AC-40) |
| 2 | `6650e757` | docs(28-03): drop the SCRIPTS ledger row of the deleted nac01-exact-value-check.ts |
| 2 | `417f69b0` | chore(28-03): delete the red-proof family (operator, AC-40) |
| 2 | `cb8d0bea` | docs(28-03): old-scripts answer carried out; kept scripts handed to 28-36 (R1) |

## What changed

- **Deleted:** `scripts/move-module.ts`, `scripts/check-restructure-commit.ts`, `scripts/triage-report.ts`, `scripts/nac01-exact-value-check.ts`, `scripts/red-proof-conversions.ts`, `scripts/red-proof-bot-wiring.ts`, `scripts/vitest.in-memory-mutant.config.ts`, `scripts/in-memory-mutant-overlay.cjs`.
- **References removed:** `requireNodeFloor.ts` table (5 entries), `entryEnvFirst.test.ts` ENV_FREE_SCRIPTS (8 entries) and its (d) comment, the plain-JS file list comment in `eslint.config.mjs` (now eight files), comments in `test/helpers/sourceGraph.ts`, `botWiring.test.ts`, `mainEntry.test.ts`, the case (g) message text in `betterleaks/fixture-check.ts`, and the STATE.md Phase 25 note about the runner's stale rows.
- **Register notes** ("... deleted in Phase 28 plan 28-03 (operator answer, AC-40) and is readable at f71004cc93d9a62ba9e917f707c4fdde75d2be7f"), appended to the free-text field of the entry citing the file, written with lib.ts `toJson`/`writeAtomic`: PN-002, AUD-REAUDIT-002, AUD-SECRET-003, AUD-TX-014, AUD-EXIT-014 (evidence `note`), `inputs/rails-test-edits.json` (entry `reason`).
- **Tests deleted:** none. No test only tested a deleted file; the AUD-SCRIPTS-011/012/017 tests belong to the kept scripts. `28-PRUNE-LIST.md` starts at unit 1335 / integration 280 / realpath 1263 / fork 63 cases with no deleted case.
- **Kept for R1 (28-36):** `scripts/revert-proof.ts`, `scripts/check-knownbug-flips.ts`, named in 28-OLD-SCRIPTS.md with "28-36 (R1)".

## Checks run

- Per commit: `npm run typecheck` exit 0; `vitest run --project unit test/unit/env/entryEnvFirst.test.ts` 6/6 pass; `check.ts --stage triage` PASS (after the ledger fix); ESLint on `requireNodeFloor.ts` and `eslint.config.mjs` clean.
- Red-proof commit: `test/unit/mainEntry.test.ts` with entryEnvFirst 14/14 pass; `test/integration/anti-rug/botWiring.test.ts` and `test/integration/dbUpgradeNodeFloor.test.ts` (the requireNodeFloor test) 12/12 pass.
- Task 2 end: `check.ts --self-test` PASS 153/153; `check.ts --stage triage` PASS fail=0; `git grep -n <basename> -- ':!.planning'` prints nothing for each of the eight basenames.
- ESLint on the changed test files reports errors already there before this plan, none on a changed line: entryEnvFirst.test.ts 10, sourceGraph.ts 6, botWiring.test.ts 3, mainEntry.test.ts 7 (non-null assertions, template expressions, void expressions, unused vars). Those files get cleaned in their later lint plans.
- Tracer gate: Task 1's verify (typecheck, entryEnvFirst, check.ts triage) passed on the committed tree before expansion.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] check.ts refused the nac01 ledger row after the deletion**
- **Found during:** Task 2 (verification after the red-proof edits; check.ts enumerates HEAD, so the nac01 commit's own pre-commit check passed while the file was still at HEAD)
- **Issue:** `ledger/SCRIPTS.json [15] scripts/nac01-exact-value-check.ts: path is not in slice SCRIPTS's enumerator at audit_base_sha or HEAD (extra ledger row)`.
- **Fix:** removed the row with lib.ts `toJson`/`writeAtomic`, the same handling Phase 27 (27-03, 27-13) used for deleted post-base files. The "readable at" note first written to that row went with it; the three findings still carry it.
- **Commit:** `6650e757`

**2. [Plan-text conflict] Hash-pinned inputs not annotated**
- 28-OLD-SCRIPTS.md listed `inputs/nac01-backup-scan.json` for a "readable at" note. Its SHA-256 is pinned in `escalations/ESC-SECRET-01.json`, and `betterleaks/FIXTURES.json` is pinned by ESC-SECRET-01 and the phase scans, so both stay as they are. Recorded in 28-OLD-SCRIPTS.md.

**3. [Process] entryEnvFirst.test.ts ran twice in Task 1** (once more only to read its pass line); no other repeat.

## Known Stubs

None.

## Self-Check: PASSED
