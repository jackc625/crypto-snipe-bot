# Phase 28: the ten finished one-time scripts (D-15 stop 1, AC-39)

Measured at `f71004cc` (2026-12-21) with `git grep -n <basename>` outside each file and one `eslint -f json` over the ten files (875 errors in total). No file in this list is changed or deleted before the operator's answer below.

**Two edits every deletion carries:** the file's entry in `scripts/lib/requireNodeFloor.ts` (the per-tool table; entries exist for triage-report, revert-proof, check-knownbug-flips, red-proof-conversions, red-proof-bot-wiring, nac01-exact-value-check) and its entry in the list in `test/unit/env/entryEnvFirst.test.ts` (all except in-memory-mutant-overlay.cjs; nac01 is also named in that file's comment at line 26).

**Note on Phase 29 use:** CLAUDE.md (2026-12-21) forbids revert proofs, flip gates and mutation checks unless a SPEC acceptance criterion names that exact check. Phase 29's SPEC does not exist yet, so whether Phase 29 runs the revert-proof, flip-gate or red-proof flows is open; the "Phase 29 use" column says what each tool would serve if a Phase 29 criterion names it.

| File | Lines | Lint errors | Code users (imports, spawns) | Tests that only test it | CI / docs | Register and planning references | Phase 29 use | Proposed answer and consequence |
|------|------:|------:|------|------|------|------|------|------|
| `scripts/triage-report.ts` | 1,051 | 355 | none | none | none (no package.json script, no workflow) | register: AUDIT-FINDINGS.md, process-notes/PN-002.json; planning files: P23 10, P25 3, P26 4, P28 5; intel JSON | none (Phase 28 closes findings with `set-triage.ts`, D-21) | **delete.** Edits: requireNodeFloor.ts, entryEnvFirst.test.ts. Tests deleted: none. PN-002 gets a "readable at `f71004cc`" note (AC-40). |
| `scripts/revert-proof.ts` | 2,382 | 335 (99 in the judge, lines 1-754; 236 in the runner/CLI) | `.planning/audit/tools/check.ts:165` and `set-triage.ts:97` import `validateProofRecord`, `judgeProofRecordFile`, `ProofFacts`; `d120.ts:28` imports `fixesOf`; `fixed-bug-scan.ts` is shared with it | `test/realpath/triage/AUD-SCRIPTS-011.test.ts` (imports `validateProofRecord`; test_id of fixed S2 AUD-SCRIPTS-011) | `test/realpath/harness/fixedBug.ts` comments (lines 7, 16); PROTOCOL.md section 10 | register: 13 files, 50 mentions (AUD-SCRIPTS-011, AUD-TESTI-031, OD-75, ESC-SECRET-04, phase-scan inputs, a review); planning files: P24 69, P25 7, P26 11, P28 6; ROADMAP, STATE-ARCHIVE | the R2 fix proof (`fixedBug` plus RED twice and GREEN twice at the fix commit, PROTOCOL section 10); the register checker keeps judging the existing Phase 24 proof records either way | **keep** (then meets R1: 335 errors to clean). Alternative **move-then-delete**: move the four imported exports and what they need (the judge, lines 1-754) into `.planning/audit/tools/`, repoint `check.ts`, `set-triage.ts`, `d120.ts` and AUD-SCRIPTS-011.test.ts, then delete the file and its runner. `.planning/` is outside lint scope (`eslint.config.mjs:26`), as the rest of the register tools already are. |
| `scripts/check-knownbug-flips.ts` | 622 | 56 | none (no import outside tests) | `AUD-SCRIPTS-012.test.ts` (imports `classifyReport`, `judgeFlips`), `AUD-SCRIPTS-017.test.ts` (spawns it); test_ids of fixed S2 AUD-SCRIPTS-012 and fixed S3 AUD-SCRIPTS-017 | none | register: AUDIT-FINDINGS.md, AUD-SCRIPTS-012, AUD-SCRIPTS-017 (12 mentions); planning files: P24 52, P25 5, P26 8, P28 5 | the AC-06 flip gate when a `knownBug` becomes `fixedBug` | **keep** (then meets R1: 56 errors). If deleted: both triage tests go, and the two fixed records need the "readable at" note; `check.ts` refuses a test_id naming no test file (self-test 41), so 28-03 checks that rule for fixed records first. |
| `scripts/red-proof-conversions.ts` | 1,966 | 40 | runs the three files below (`MUTANT_CONFIG`, `OVERLAY_PATH`); imported by red-proof-bot-wiring.ts:53 | none | comments only: `test/helpers/sourceGraph.ts:23`, `test/integration/anti-rug/botWiring.test.ts:47`, `test/unit/mainEntry.test.ts:226` | register: inputs/rails-test-edits.json; planning files: P23 29, P24 83, P25 13, P26 15, P27 21, P28 5; STATE.md, a HANDOFF file, intel JSON | in-memory mutant runs; 20 of 67 rows are stale; Phase 29 HYG-03 owns it | **operator's call** for the family of four (keep for HYG-03, or delete). Delete: four files, the three comments, requireNodeFloor.ts (2 entries), entryEnvFirst.test.ts (3 entries), the overlay mention in `eslint.config.mjs:77`; no test deleted. |
| `scripts/red-proof-bot-wiring.ts` | 342 | 19 | imports red-proof-conversions.ts, loads the overlay | none | comment in botWiring.test.ts:47 | planning files: P23 2, P24 4, P25 3, P26 6, P27 4, P28 5 | with red-proof-conversions | with red-proof-conversions |
| `scripts/vitest.in-memory-mutant.config.ts` | 168 | 3 | used by red-proof-conversions.ts:70 | none | none | register: AUDIT-FINDINGS.md, AUD-EXIT-014 (2 mentions); planning files: P23 8, P26 12, P28 5 | with red-proof-conversions | with red-proof-conversions; if deleted, AUD-EXIT-014 gets the "readable at" note |
| `scripts/in-memory-mutant-overlay.cjs` | 149 | 5 | loaded by red-proof-bot-wiring.ts:59, red-proof-conversions.ts:71, the config above (line 68) | none | `eslint.config.mjs:77` comment | planning files: P23 8, P24 1, P26 6, P28 5 | with red-proof-conversions | with red-proof-conversions |
| `scripts/nac01-exact-value-check.ts` | 574 | 18 | none (`betterleaks/fixture-check.ts:826` and `FIXTURES.json:125` name it in text only) | none | entryEnvFirst.test.ts comment line 26 | register: AUDIT-FINDINGS.md, AUD-REAUDIT-002, AUD-SECRET-003, AUD-TX-014, inputs/nac01-backup-scan.json, ledger/SCRIPTS.json (13 mentions); planning files: P22 8, P25 6, P26 7, P28 5; baselines/safe01-offmachine.json | none (Phase 22 backup scan, done) | **delete.** Edits: requireNodeFloor.ts, entryEnvFirst.test.ts (entry and comment), the fixture-check.ts message text. Tests deleted: none. Records AUD-REAUDIT-002, AUD-SECRET-003, AUD-TX-014, nac01-backup-scan.json and SCRIPTS.json get the "readable at" note. |
| `scripts/check-restructure-commit.ts` | 1,563 | 33 | imported by move-module.ts:50 | none | none | register: none; planning files: P27 62, P28 5; STATE.md | none (Phase 27 restructure, done) | **delete**, together with move-module.ts. Edits: entryEnvFirst.test.ts (no requireNodeFloor entry). Tests deleted: none. No register record. |
| `scripts/move-module.ts` | 350 | 11 | none | none | none | register: none; planning files: P27 13, P28 4; STATE.md | none (Phase 27 restructure, done) | **delete.** Edits: entryEnvFirst.test.ts. Tests deleted: none. No register record. |

**Lint cost of the proposal:** deleted 417 errors (triage-report 355, nac01 18, check-restructure-commit 33, move-module 11); kept and cleaned under R1 391 (revert-proof 335, check-knownbug-flips 56), plus 67 if the red-proof family stays (40 + 19 + 3 + 5). With move-then-delete for revert-proof the 335 leave `scripts/`.

## Operator answer

**Answer (2026-12-21, D-15 stop 1): `proposed-plus-red-proof`** — "As proposed, and also delete the red-proof family (four files)."

- **Delete (8 files, carried out in 28-03, not in 28-02):** `scripts/triage-report.ts`, `scripts/nac01-exact-value-check.ts`, `scripts/check-restructure-commit.ts`, `scripts/move-module.ts`, `scripts/red-proof-conversions.ts`, `scripts/red-proof-bot-wiring.ts`, `scripts/vitest.in-memory-mutant.config.ts`, `scripts/in-memory-mutant-overlay.cjs`. Each deletion carries the edits and "readable at `f71004cc`" notes named in its row above (AC-40).
- **Keep and lint-clean under R1 (391 errors):** `scripts/revert-proof.ts` (335) and `scripts/check-knownbug-flips.ts` (56), in place. No move to `.planning/audit/tools/`.
- Lint effect: 484 errors leave `scripts/` with the deleted files (417 + 67).

## Done (28-03, 2026-12-21)

The answer is carried out. Every deleted file is readable at `f71004cc`; `git grep -n <basename> -- ':!.planning'` prints nothing for each of the eight.

| Commit | Deleted | Reference edits and register notes |
|--------|---------|------------------------------------|
| `e356fad6` | `scripts/move-module.ts`, `scripts/check-restructure-commit.ts` | entryEnvFirst.test.ts (2 entries); no register record |
| `c8695160` | `scripts/triage-report.ts` | requireNodeFloor.ts, entryEnvFirst.test.ts; PN-002 note |
| `e50c659f` | `scripts/nac01-exact-value-check.ts` | requireNodeFloor.ts, entryEnvFirst.test.ts (entry and comment), fixture-check.ts message; AUD-REAUDIT-002, AUD-SECRET-003, AUD-TX-014 notes |
| `6650e757` | (register) | SCRIPTS ledger row of the deleted nac01 script removed (check.ts refuses a row for a path at neither the base nor HEAD) |
| `417f69b0` | `scripts/red-proof-conversions.ts`, `scripts/red-proof-bot-wiring.ts`, `scripts/vitest.in-memory-mutant.config.ts`, `scripts/in-memory-mutant-overlay.cjs` | requireNodeFloor.ts (2), entryEnvFirst.test.ts (3), comments in eslint.config.mjs, sourceGraph.ts, botWiring.test.ts, mainEntry.test.ts; AUD-EXIT-014 and inputs/rails-test-edits.json notes; STATE.md stale-rows note removed |

Not edited: `inputs/nac01-backup-scan.json` and `tools/betterleaks/FIXTURES.json` still name the nac01 script; both are SHA-256-pinned by other register files (ESC-SECRET-01, the phase scans), so a note there would break the pins. They are historical records of the Phase 22 scan.

Kept:

- `scripts/revert-proof.ts`: kept — lint-cleaned in 28-36 (R1). R1 met: `6d9dedb9` (ESLint 0 problems apart from no-unnecessary-condition, 0 index-access errors).
- `scripts/check-knownbug-flips.ts`: kept — lint-cleaned in 28-36 (R1). R1 met: `39cdc2ba` (ESLint 0 problems apart from no-unnecessary-condition, 0 index-access errors).
