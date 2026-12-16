---
phase: 27-domain-restructure-runtime-seams
plan: 05
subsystem: infra
tags: [restructure, pure-move, codemod, infra, nonce-lock, database, provider]

requires:
  - phase: 27-04
    provides: "27-PLACEMENT.md approved (D-27) with the infra targets, move order and dependency matrix"
  - phase: 27-03
    provides: "scripts/move-module.ts codemod and scripts/check-restructure-commit.ts judge"
  - phase: 27-02
    provides: "check:deps, check:sizes and the invariant baseline"
provides:
  - "All 22 files 27-PLACEMENT.md assigns to 27-05 live at their approved src/infra/ paths, with no file left at an old path and no shim"
  - "src/infra/logger.ts, notifier.ts, broadcast.ts, abis/amounts/withTimeout/repoRoot/redact/telegramMarkdown/processLock/boundedRequest/logRange.ts, singleton.ts, epoch.ts, twoStageShutdown.ts"
  - "src/infra/concurrency/nonceAuthority.ts and exitManager.ts (registration homes, file names kept)"
  - "src/infra/db/index.ts (db surface) with dbPath.ts, dbSchema.ts, dbUpgrade.ts beside it"
  - "src/infra/providers/index.ts (providers surface)"
  - "Restructure judge: a list's trailing comma is not a token change (prettier rewrap of a lengthened import)"
affects: [27-06, 27-07, 27-08, 27-09, 27-10, 27-11, 27-12, 27-13]

actuals:
  tokens: 92180
  tasks: 3
  commits: 21
plan_head_before: 5771e5e5154a13353c82d53539226ef20253a5c7
plan_head_after: 014fbe48f0c8c33ca83753841e6562c27286b5c5

tech-stack:
  added: []
  patterns:
    - "Move commit = codemod run + per-commit checks + judge; string-embedded paths the codemod lists as manual checks are fixed in a separate chore(27-NN) commit right after"
    - "Path text that code uses (fixture sources, self-test sources, mutant find/replace text) follows a move; descriptive titles, diagnostic messages and env descriptions stay as history"

key-files:
  created:
    - src/infra/logger.ts
    - src/infra/notifier.ts
    - src/infra/broadcast.ts
    - src/infra/concurrency/nonceAuthority.ts
    - src/infra/concurrency/exitManager.ts
    - src/infra/db/index.ts
    - src/infra/db/dbPath.ts
    - src/infra/db/dbSchema.ts
    - src/infra/db/dbUpgrade.ts
    - src/infra/providers/index.ts
  modified:
    - scripts/check-restructure-commit.ts
    - scripts/check-realpath-mocks.ts
    - scripts/check-signing-census.ts
    - scripts/red-proof-conversions.ts
    - test/realpath/ordering/identity.test.ts
    - test/realpath/harness/world.ts
    - test/realpath/harness/setup.ts

key-decisions:
  - "twoStageShutdown.ts moved in 27-05 (27-PLACEMENT.md row 103 and section 8 assign it here; the plan's task list omitted it; must_have 1 requires every 27-05 row)"
  - "Restructure judge drops a list's trailing comma from the token stream (kept after an array elision); without it a correct pure move failed when prettier rewrapped a lengthened import"
  - "String-embedded paths that code uses follow a move in a separate chore commit; test titles, diagnostic messages (incl. the AUD-DB-030 asserted text) and the src/config.ts:406 env description stay as history"
  - "red-proof-conversions main-imports-* rows keep their recorded names (main-imports-db in 23-31-SUMMARY.md RED-OK lines); only the db specifier changed"

patterns-established:
  - "Follow-up chore commit per move with manual checks: judged as 'none', verified by the touched tool's own self-test or test file"

requirements-completed: [STRUCT-01, STRUCT-03]

coverage:
  - id: D1
    description: "Every infra file 27-PLACEMENT.md assigns to 27-05 (22 rows) lives at its approved path; no old path remains"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "placement-row loop over 27-PLACEMENT.md rows with plan 27-05 (test -f target, ! -e old): 22 rows, no MISSING/OLD STILL"
        status: pass
      - kind: other
        ref: "npm run check:deps (135 modules, 0 violations)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every move commit is a pure move (AC-5/AC-7, no shim) and passed typecheck and check:vi-mock when made (AC-4)"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-05 (21 commits judged, 0 failed)"
        status: pass
      - kind: other
        ref: "npm run typecheck && npm run check:vi-mock && npm run format:check (per commit and at HEAD)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Lock modules keep their identity and the census keeps its floor (AC-47, AC-49)"
    requirement: STRUCT-03
    verification:
      - kind: integration
        ref: "test/realpath/ordering/identity.test.ts and boot.test.ts (14/14)"
        status: pass
      - kind: other
        ref: "npm run check:census (17 sites, locked 15, unlocked 2, floor 17, 0 problems; exceptions file unchanged)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Gate-script literals follow the moves (census LOCK_MODULE_REL, realpath-mocks ALLOWED_MODULES and self-test, census fixtures)"
    verification:
      - kind: other
        ref: "npm run check:realpath-mocks (0 violations); node scripts/check-realpath-mocks.ts --self-test (27/27); node scripts/check-signing-census.ts --self-test (102/102)"
        status: pass
      - kind: unit
        ref: "test/unit/realpathMockGate.test.ts, test/unit/sourceTextGate.test.ts, test/realpath/triage/AUD-SCRIPTS-002.test.ts, AUD-SCRIPTS-021.test.ts"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 05: Infra Moves Summary

**All 22 infra modules (logger, notifier, broadcaster, 10 helpers, singleton and epoch guards, twoStageShutdown, the nonce lock and exit manager, the database family and the provider) moved to their approved src/infra/ paths. There are 14 judged pure-move commits and no shims. Census, identity test and mock gates are unchanged in result.**

## Performance

- **Duration:** 35 min
- **Started:** 2026-12-16T21:35:10Z
- **Completed:** 2026-12-16T22:10:23Z
- **Tasks:** 3 (tracer gate passed after Task 1)
- **Files modified:** 285 (references rewritten by the codemod; 22 renames)

## Accomplishments

- The whole infra layer of 27-PLACEMENT.md now sits under `src/infra/`. Every importer, `vi.mock`/`vi.doMock`/`vi.doUnmock` specifier and gate-script literal was rewritten in the same commit as its move.
- Moving the broadcaster to `src/infra/broadcast.ts` removes the notifier and anti-rug edges into `api/` (R-API-LEAF); `src/api/ws/` keeps `handler.ts`.
- The registration homes kept their file names (`infra/concurrency/nonceAuthority.ts`, `infra/concurrency/exitManager.ts`, `infra/epoch.ts`). The identity test's specifiers changed only in move commits (AC-47) and it passes 7/7.
- The census still finds 17 transaction-signing sites (locked 15, unlocked 2) against floor 17, and `signing-census-exceptions.json` is unchanged (AC-49).
- db.ts sits one folder deeper now. That does not change which file opens: `findRepoRoot` walks up to the package.json, and `createRequire` in the provider resolves through node_modules.

## Task Commits

Each move commit ran the codemod, then `npm run typecheck`, `npm run check:vi-mock`, `npm run format:check`, the moved module's own tests and the gate naming it, and was then judged with `node scripts/check-restructure-commit.ts --rev HEAD`.

| # | Commit | Subject | Judge | typecheck | check:vi-mock | Module tests / gates |
|---|--------|---------|-------|-----------|---------------|----------------------|
| T1 | `52a158fc` | move: logger to src/infra/logger.ts (140 refs, 123 files) | PASS move | pass | pass (654 calls, 0) | check:realpath-mocks 0 violations; no test named for logger |
| T1 | `05b0b09f` | chore: logger string-embedded paths | PASS none | — | — | realpath-mocks --self-test 27/27 |
| T2 | `08d3fc59` | move: abis, amounts, withTimeout, repoRoot, redact, telegramMarkdown, processLock (69 refs) | PASS move | pass | pass | redact, withTimeout, v3Abis, processLock, amountReaders 51/51; triage stage PASS |
| T2 | `83be32de` | chore: processLock string-embedded paths | PASS none | — | — | AUD-SCRIPTS-002 2/2 |
| T2 | `7f84ee71` | move: singleton and epoch guards (15 refs) | PASS move | pass | pass | singleton.test + identity 50/50; triage PASS |
| T2 | `2d7e788a` | move: twoStageShutdown (5 refs) | PASS move | pass | pass | twoStageSigint 5/5 |
| T2 | `e571fd2f` | move: broadcaster to src/infra/broadcast.ts (44 refs) | PASS move | pass | pass | check:realpath-mocks 0 violations |
| T2 | `0aa31dcf` | chore: broadcaster in realpath-mocks self-test | PASS none | — | — | --self-test 27/27 |
| T2 | `5c9a7aca` | move: boundedRequest and logRange (16 refs) | PASS move | pass | pass | logRange 11/11 |
| T2 | `1bb0c1cd` | move: notifier (91 refs, 74 files) | PASS move | pass | pass | notifierRefusal unit+integration 8/8; realpath-mocks 0 |
| T2 | `4ca98a77` | chore: notifier string-embedded paths | PASS none | — | — | --self-test 27/27 |
| T3 | `f89ab667` | fix: judge ignores a list's trailing comma | PASS none | pass | — | re-judged 27-05 (11) and 27-03 (6): 0 failed |
| T3 | `a091f5c3` | move: nonceAuthority to infra/concurrency (91 refs, 59 files) | PASS move | pass | pass | check:census 17 sites/floor 17/0 problems; nonceAuthority + nonceLock 37/37 |
| T3 | `84aab96a` | chore: census fixture sources | PASS none | — | — | census --self-test 102/102; AUD-SCRIPTS-021 1/1 |
| T3 | `44f178cc` | move: exitManager to infra/concurrency (60 refs) | PASS move | pass | pass | identity 7/7 |
| T3 | `b9714db0` | move: db to src/infra/db/index.ts (144 refs, 108 files) | PASS move | pass | pass | db unit tests + identity + boot 78/78; realpath-mocks 0; triage PASS |
| T3 | `99327c92` | chore: db string-embedded paths | PASS none | pass | — | realpathMockGate, sourceTextGate, AUD-SCRIPTS-002 20/20; --self-test 27/27 |
| T3 | `148ba58d` | move: dbSchema (36 refs) | PASS move | pass | pass | migrations golden 32/32; triage PASS |
| T3 | `c29c284d` | move: dbPath (18 refs) | PASS move | pass | pass | dbGuards 24/24; triage PASS |
| T3 | `16bcbe8e` | move: dbUpgrade (4 refs) | PASS move | pass | pass | dbUpgrade + dbUpgradeNodeFloor 11/11 |
| T3 | `014fbe48` | move: provider to src/infra/providers/index.ts (44 refs) | PASS move | pass | pass | provider, wsReconnect, wsReconnectBackfill, wsOwner 36/36; triage PASS |

`format:check` passed before every move commit. The plan's last commit passes the judge over all 21 commits, typecheck, check:vi-mock, check:realpath-mocks, check:census, format:check, check:deps (0 violations), and the identity and boot tests (14/14).

## Files Created/Modified

- `src/infra/` (22 moved modules; see `provides`). Bodies are unchanged. Only their own relative specifiers follow the move.
- `scripts/check-restructure-commit.ts`: trailing-comma normalization (`trailingCommas()`), header updated.
- `scripts/check-realpath-mocks.ts`, `scripts/check-signing-census.ts`, `scripts/red-proof-conversions.ts`: codemod-rewritten literals, plus the string-embedded paths in the chore commits.
- `test/realpath/ordering/identity.test.ts`, `test/realpath/harness/world.ts`, `test/realpath/harness/setup.ts` and about 250 importer/mock files: specifiers only.
- `.planning/audit/ledger/DB.json`, `TX.json`: rows of repoRoot, processLock, singleton, epoch, dbPath and dbSchema dropped (not present at audit_base_sha). The triage stage passes after each such commit.

## Decisions Made

- **twoStageShutdown moved here.** 27-PLACEMENT.md (row 103, section 8, F7, D-30) assigns `src/twoStageShutdown.ts` → `src/infra/twoStageShutdown.ts` to 27-05, and the plan's must_have requires every 27-05 row. The plan's Task 2 list omitted it.
- **Move order.** 27-PLACEMENT.md section 8 says pure-move order is guidance. Task 2 followed its order (helpers, guards, twoStageShutdown, broadcaster, then boundedRequest/logRange, then notifier). Task 3 followed the plan text (nonceAuthority, exitManager, db, dbSchema, dbPath, dbUpgrade, provider).
- **Manual-check lines.** Text that code uses as a path was updated in a separate `chore(27-05):` commit after each move. That covers fixture program sources, self-test sources, mutant find/replace text and temp-root stub imports. Descriptive text stays as history, like comments (SPEC Out of scope): `describe`/`it` titles, `what:` descriptions, diagnostic `setupError`/`fail` messages (AUD-DB-030 asserts one of them verbatim), the `src/config.ts:406` env-variable description (runtime text) and knip.json fixture-name globs.
- **red-proof row names.** `main-imports-config/-db/-bot` keep their names because 23-31-SUMMARY.md records them as RED-OK lines that `--check-summaries` reads. The row list now pairs each name with its specifier.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The restructure judge failed a correct pure move on a prettier trailing comma**
- **Found during:** Task 3 (nonceAuthority move)
- **Issue:** The longer specifier pushed the `withNonceLock` import in `src/exitEngine.ts` past the print width. The codemod's prettier pass wrapped it and added a trailing comma, and the judge's token stream counted that comma: `FAIL move ... src/exitEngine.ts: changes more than references to moved files, at line 37`. The judge's own header says a prettier reflow is not a change. The trailing comma was the gap in that rule.
- **Fix:** `tokenize()` now leaves out a comma that is the last child of a SyntaxList, except after an elision (`[a, ,]`, where it is an array hole). The first attempt keyed on the comma's `parent`. Token `parent` is the owning node, not the SyntaxList, so that version changed nothing. Its commit was undone with `git reset --soft HEAD~2` (unpushed) and replaced by the walk-based version. One-off checks: wrapped and single-line imports are equal, `[a, ,]` ≠ `[a,]`, `[,]` ≠ `[]`, `f(a,b,)` = `f(a,b)`. No permanent test was added (D-02).
- **Files modified:** scripts/check-restructure-commit.ts
- **Verification:** re-judged 27-05 (11 commits) and 27-03 (6 commits), 0 failed; the recommitted move passes.
- **Committed in:** `f89ab667`

**2. [Rule 3 - Blocking] Manual-check paths the codemod cannot rewrite (expected, per 27-03)**
- **Found during:** Tasks 1-3
- **Issue:** Without these edits, the realpath-mocks self-test, the census self-test fixtures, the AUD-SCRIPTS-002/-021 temp programs and the gate tests would name paths that no longer exist.
- **Fix:** Five `chore(27-05):` commits (`05b0b09f`, `83be32de`, `0aa31dcf`, `4ca98a77`, `84aab96a`) plus `99327c92`. Each was verified by the touched tool's self-test or test file.
- **Committed in:** listed above

**3. [Rule 2 - Placement completeness] twoStageShutdown added to Task 2** (see Decisions). Committed in `2d7e788a`.

---

**Total deviations:** 3 (2 blocking, 1 placement completeness). **Impact:** no behavior change, and no assertion or expected value was changed to make a move pass. The judge change only widens what counts as "the same code" by a token that never carries meaning.

## Issues Encountered

- `node scripts/red-proof-conversions.ts --check-manifest` prints 17 `MANIFEST-FAIL find-not-once` rows. They all predate this plan: STATE.md:133 records the stale `find:` strings, left for Phase 29 HYG-03. The set was compared before and after each follow-up commit and stayed the same 17. One row (`dotenv-unguarded-notifier`) now names `src/infra/notifier.ts` because the codemod rewrote its `file:` literal. The rows this plan touched (`preflight-imports-bot`, the lock-import rows, `main-imports-*`) do not appear as failures from these edits. The 17 include `lock-import-preflight-cli`, whose stale `dotenv` find text was already broken.
- Severity findings: none. No capital-safety or src/ bug was found during the moves. The judge gap is a test-tool bug in scripts/, fixed above.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 27-06 (config, chain, safety, risk, submission, exit-leaf moves) can import infra at its final paths.
- For 27-07/27-08: `src/infra/db/index.ts` still imports `../../utils/envNumber.ts`, and `src/infra/providers/index.ts` imports `../../config.ts` and `../../utils/envNumber.ts`. These follow when 27-06 moves envNumber/config.
- `AUD-SCRIPTS-002`'s temp-directory stubs and `scriptsStatic.ts` (`PROCESS_LOCK_FILE`, `DB_FILE`) now name the infra paths. A later move of these modules must check them again.

## Self-Check: PASSED

- Files: all 22 targets of the 27-05 placement rows exist (`test -f`), and no old path exists.
- Commits: all 21 hashes above are on this branch (`git log 5771e5e5..HEAD`).
- Plan verification: judge 21/21 PASS; typecheck, check:vi-mock, check:realpath-mocks, check:census, format:check and check:deps pass at `014fbe48`.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
