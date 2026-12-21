---
phase: 27-domain-restructure-runtime-seams
plan: 13
subsystem: restructure
tags: [restructure, entry-point, app, bot-ts, d-20, d-28, od-79, ac-19, ac-20, nac-6]

requires:
  - phase: 27-12
    provides: bot.ts reduced to the app pieces; the bot view (test/helpers/botModules.ts) with its composition list; R2 shutdown-machine accessor
provides:
  - src/app/main.ts, the only entry (Node floor, env loader, args, single-instance lock, then the orchestrator by import())
  - src/app/{nodeFloor,exitWatchdog,shutdown,resumeExit,resumeAntiRug,boot,orchestrator}.ts; src/bot.ts, src/main.ts, src/guards/, src/utils/ gone
  - direct-entry guard deleted (D-20); mainEntry tests (5) and (6) rewritten for the entry that remains
  - start-command text, docs, CI comment and STATE notes name src/app/main.ts (D-28, AC-20)
affects: [27-14, 27-W2-gate, 27-31-docs, 29-HYG-03]

actuals:
  tokens: 73965
  tasks: 3
  commits: 18
plan_head_before: 0ebbfee56160016ca1ae86880cdf1713b2443bd3
plan_head_after: ac2ef164a4b4f87b8050e999143fbcf4cb6b7ae0

tech-stack:
  added: []
  patterns:
    - "When a split removes the last named use of an import, the shrunk file keeps a bare import at the same position (scratch keeporder check), so every import-time-acting module keeps its relative order; checked per split by a static evaluation-order comparison against c2005645"
    - "When a split would leave exactly one module's statements, the remainder moves whole with the codemod, so references in non-specifier positions (repo-root literals, join runs, red-proof rows) are rewritten in the same commit"

key-files:
  created:
    - src/app/shutdown.ts
    - src/app/resumeExit.ts
    - src/app/resumeAntiRug.ts
    - src/app/boot.ts
  modified:
    - src/app/main.ts (moved from src/main.ts)
    - src/app/nodeFloor.ts (moved from src/guards/nodeFloor.ts)
    - src/app/exitWatchdog.ts (moved from src/utils/exitWatchdog.ts)
    - src/app/orchestrator.ts (the rest of src/bot.ts, moved)
    - test/unit/mainEntry.test.ts
    - test/helpers/botModules.ts
    - test/unit/rails/spawnSites.test.ts
    - test/unit/bot/twoStageSigint.test.ts
    - scripts/red-proof-conversions.ts
    - scripts/deliberate-buy.ts
    - package.json
    - knip.json
    - .github/workflows/test.yml
    - README.md
    - docs/operations/going-live.md
    - docs/operations/anti-rug-rollout.md
    - docs/DEVELOPMENT.md
    - docs/GETTING-STARTED.md
    - docs/CONFIGURATION.md
    - .planning/STATE.md

key-decisions:
  - "D-20 ran before the entry move: the move alone turned mainEntry test (5) red because bot.ts's direct-start refusal had to name the entry file, and D-28 deletes that refusal (it is not edited). The section 8 order of moves is guidance, so the deletion and the test rewrite went first."
  - "The last bot.ts piece (the four orchestrator statements) moved whole to src/app/orchestrator.ts with the codemod instead of a split: the result is the same as a one-fragment split, and the move rewrites the repo-root literals and red-proof rows a split commit cannot re-target."
  - "Import-time order is kept with bare imports: chain/chainStop.ts, exitManager.ts and others stay at their old positions after a split removes their last named use. The static evaluation order still shows only the five package-only inversions 27-12 recorded."
  - "The import smoke keeps loading the bot graph: src/bot.ts in its entry list became src/app/orchestrator.ts rather than being removed (the plan said remove it), because no other entry loads that graph."
  - "The red-proof row bot-guard-not-first (already failing, stale) is retired with the guard D-20 deleted, so the manifest ends at 16 failing rows, all from the original 17. The rewritten tests (5) and (6) get new rows on the Node floor, written but not run (D-02)."
  - "README.md's run commands and entry sentences follow AC-20 too: it is outside docs/, but the operator can start the bot from it."

patterns-established:
  - "Boot-order guard for app splits: keeporder.cjs plus evalorder/effects against c2005645 before every commit"

requirements-completed: [STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04]

coverage:
  - id: D1
    description: "src/app/main.ts is the only entry; the lock is taken before anything stateful loads (NAC-6)"
    requirement: STRUCT-04
    verification:
      - kind: unit
        ref: "test/unit/mainEntry.test.ts (tests 1-6, 4-6 for the entry that remains)"
        status: pass
      - kind: integration
        ref: "test/integration/mainStartup.test.ts, test/integration/processLock.test.ts"
        status: pass
      - kind: other
        ref: "npm run check:smoke (43 of 43 entries)"
        status: pass
    human_judgment: false
  - id: D2
    description: "bot.ts dissolved into app/ verbatim; src/ holds only the 13 domain folders; boot order (AUD-BUY-038) unchanged"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-13 (18 commits, 0 failed)"
        status: pass
      - kind: integration
        ref: "test/realpath/ordering (boot.test.ts AUD-BUY-038 pins) at every split and the final move"
        status: pass
      - kind: other
        ref: "npm run check:census (17 sites, 15 locked, unlocked list unchanged) at every commit"
        status: pass
    human_judgment: false
  - id: D3
    description: "Direct-entry guard deleted with its test, fixtures, knip entries and ledger rows (D-20)"
    requirement: STRUCT-04
    verification:
      - kind: other
        ref: "npm run knip; node .planning/audit/tools/check.ts --stage triage"
        status: pass
    human_judgment: false
  - id: D4
    description: "Start-command text, docs, CI and STATE notes name src/app/main.ts (D-28, AC-20)"
    requirement: STRUCT-01
    verification:
      - kind: integration
        ref: "test/realpath/globalRejection.test.ts, test/realpath/triage/AUD-DB-042.test.ts, AUD-DB-009, AUD-DB-027, test/unit/mainArgs.test.ts, test/unit/startCommandText.test.ts"
        status: pass
      - kind: other
        ref: "git grep -nE \"node(\\.exe\\\"?)? src/(main|bot)\\.ts\" -- .github docs package.json finds nothing"
        status: pass
    human_judgment: false

duration: 38min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 13: Finish dissolving bot.ts into app/ and move the entry to src/app/main.ts Summary

**The bot now starts only from `src/app/main.ts`, and the lock is still taken first. Five verbatim splits and moves dissolved bot.ts into `src/app/` (shutdown, resumeExit, resumeAntiRug, boot, orchestrator), the direct-entry guard is deleted, and every start instruction names the new command.**

## New start command

- Git Bash: `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/app/main.ts`
- PowerShell: `cd C:\Users\jackc\WebstormProjects\crypto-snipe-bot; & "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/app/main.ts`
- Deliberate buy: the same line with ` --deliberate-buy --chain <chain> --token <0x…> --amount <eth>` after `src/app/main.ts`.
- `npm start` is `node src/app/main.ts` (still not for real runs). Stop is unchanged: Ctrl+C once in the bot's terminal.
- D-31: nothing outside the repository starts the bot (operator), so there is nothing outside the repository to update. `dist/` is untracked (git-ignored) and stale. The operator was not asked about it, and this plan leaves it untouched.

## Performance

- **Duration:** 38 min (2026-12-17T04:49:29Z to about 05:28Z)
- **Tasks:** 3 of 3
- **Commits:** 18 (all judged PASS)
- **Files changed:** 57 (+1821 / -2045)

## Accomplishments

- `src/app/main.ts` is the only entry. Its statement order is unchanged: Node floor, env loader, arguments, single-instance lock, then `import('./orchestrator.ts')` inside `startBot`.
- `src/bot.ts`, `src/main.ts`, `src/guards/` and `src/utils/` are gone, with no stubs. `ls src` shows the 13 domain folders.
- The app pieces sit where 27-PLACEMENT.md 2.1 puts them, in the section 8 order (shutdown > resumeExit > resumeAntiRug > boot > orchestrator).
- D-20: the guard is deleted. mainEntry (5) now asserts that only the entry reads `import.meta.main` and that no module calls the start at load. (6) asserts that the Node floor loads only built-ins and that neither boot file calls console.
- D-28 (OD-79): the three BOT STOPPED alerts, the usage line and the deliberate-buy help text name `src/app/main.ts`, in one `behavior(27-13)` commit.
- AC-20: the docs, README, CI comment and STATE Operating Notes name `src/app/main.ts`.

## Task Commits

| # | Commit | Type | What | Checks |
|---|--------|------|------|--------|
| 1 | `db5f517` | refactor | D-20: delete src/guards/directEntry.ts, its bot.ts import and refusal block, directEntryGuard.test.ts with 5 fixtures (incl. directEntryFixtureGuard and the orphaned importMarker), knip entries, 7 ledger rows; rewrite mainEntry (5) and (6) | typecheck, vi-mock, census, mainEntry, startCommandText, mainArgs, mainStartup, processLock, smoke, knip, triage; judge PASS |
| 2 | `5f88438` | chore | Retire the 4 red-proof rows of the deleted guard; new rows for (5)/(6) on the Node floor | check-manifest (16), typecheck |
| 3 | `93bba70` | move | main.ts → src/app/main.ts, guards/nodeFloor.ts → src/app/nodeFloor.ts (codemod, 28 refs in 19 files; start script) | typecheck, vi-mock, census, mainEntry, mainArgs, botNodeFloor, nodeFloor, entryEnvFirst, mainStartup, processLock, singleton, smoke, triage; judge PASS (move) |
| 4 | `685fc5e` | chore | Red-proof entry rows follow the move (processLock specifier, main-imports-* specs, lock-import-main) | check-manifest (16) |
| 5 | `5f6f516` | behavior | Start-command text names src/app/main.ts (OD-79, D-28) | typecheck, vi-mock, census, mainArgs, startCommandText, mainEntry, globalRejection, AUD-DB-042, AUD-DB-009, AUD-DB-027, smoke; check:commits PASS |
| 6 | `ae0ba7c` | move | utils/exitWatchdog.ts → src/app/exitWatchdog.ts | test/unit/bot, mainStartup, ordering, AUD-API-002, smoke, census; judge PASS (move) |
| 7 | `271ec92` | split | app/shutdown.ts (15 statements) | eval order same; test/unit/bot, mainStartup, botWiring, pauseFlow, ordering, AUD-API-002, globalRejection, buyShutdownDrain, AUD-BUY-045, AUD-BUY-050, AUD-DB-042, AUD-ANTIRUG-026, smoke, census; judge PASS (split) |
| 8 | `366b95e` | chore | Red-proof grace-knob-ignored row → app/shutdown.ts | check-manifest (16) |
| 9 | `e28a535` | split | app/resumeExit.ts (4 statements) | eval order same; base set + harnessRestart, AUD-ANTIRUG-010, AUD-ANTIRUG-018; judge PASS |
| 10 | `4c8a26b` | split | app/resumeAntiRug.ts (14 statements) | eval order same; base set + AUD-ANTIRUG-008/010/024/025/027, AUD-BUY-043, AUD-BUY-061; judge PASS |
| 11 | `8b3e658` | split | app/boot.ts (2 statements, bootFromResume whole) | eval order same; base set + midRunWalletCheck, AUD-ANTIRUG-010, AUD-BUY-043, harnessRestart; judge PASS |
| 12 | `551bb38` | chore | Red-proof rows on bot.ts → app/boot.ts, execution/deliberateRecord.ts, execution/snipeV3.ts, execution/submitBuy.ts | check-manifest (16) |
| 13 | `f2fc885` | test | twoStageSigint imports createTwoStageShutdown from src/infra/twoStageShutdown.ts | typecheck, twoStageSigint |
| 14 | `a4937a7` | refactor | Drop bot.ts's export-from re-exports (27-PLACEMENT.md 2.18) | test/unit/bot, mainStartup, botWiring, ordering, smoke, knip, census; judge PASS |
| 15 | `7bb9b62` | move | The rest of bot.ts → src/app/orchestrator.ts (codemod, 56 refs in 9 files) | eval order same; test/unit/bot, mainEntry, singleton, mainStartup, processLock, botWiring, pauseFlow, midRunWalletCheck, preflightInvocation, preflightCli, ordering, AUD-API-002, globalRejection, buyShutdownDrain, buyIntentKillPoints, recordingsGuard, AUD-EXIT-032, AUD-EXIT-044, smoke, census; judge PASS (move) |
| 16 | `2dce5ba` | test | spawnSites allow-list gains the bot view's computed import() | spawnSites, typecheck |
| 17 | `38b2baa` | chore | Red-proof bot-loading mutants name src/app/orchestrator.ts | check-manifest (16) |
| 18 | `ac2ef16` | docs | Start and stop instructions name src/app/main.ts (AC-20) | plan grep empty, format:check |

Final checks at HEAD: `check-restructure-commit --plan 27-13` (18 judged, 0 failed), typecheck, check:vi-mock, check:census (17 sites, 15 locked, floor 17, unlocked list unchanged), mainArgs, botNodeFloor, nodeFloor, entryEnvFirst, startCommandText and spawnSites, plus knip, format:check, the audit triage stage, check:commits and check:cycles. All pass. The red-proof manifest has 16 failing rows, all of them pre-existing.

## New module sizes (code lines, `check-sizes --print`)

app/resumeAntiRug 308, app/main 206, app/shutdown 192, app/boot 184, app/orchestrator 184, app/resumeExit 165, app/exitWatchdog 57, app/nodeFloor 19. All are under 400. One function is over 120 code lines: `bootFromResume` (161), moved whole as 2.1 says. The Wave 4 break-ups handle the function-size gate.

## AC-20 reference list (file:line after this plan)

- `package.json:12` `"start": "node src/app/main.ts"`
- `scripts/deliberate-buy.ts:45` launches `path.join(root, 'src', 'app', 'main.ts')`; usage text at :35, header at :4-5, :22
- `src/app/main.ts:65` the usage line; :9, :14 header start commands; :319 `import('./orchestrator.ts')` after the lock
- Alerts: `src/app/orchestrator.ts` (startup failure), `src/app/shutdown.ts` (unhandled rejection, uncaught exception)
- Ctrl+C proof entry `test/realpath/operator/ctrlCEntry.ts` names no entry file (it imports `src/infra/twoStageShutdown.ts`); nothing to change
- Child-process paths: `test/integration/fixtures/startupFailureChild.ts`, `test/realpath/fixtures/{buyKillChild,globalRejectionChild}.ts`, `test/realpath/triage/AUD-BUY-043.test.ts`, `test/realpath/triage/fixtures/{AUD-SCRIPTS-020-boot,bundleWaitCrash,hostHeaderCrash,unhandledRejectionCrash,wsReconnectRefused}.ts`, `test/unit/env/entryEnvFirst.test.ts:37,282`, `test/unit/guards/singleton.test.ts:96`, `test/rails/probes/importProbe.ts:62` (entries `src/app/main.ts`, `src/app/orchestrator.ts`)
- CI: `.github/workflows/test.yml:141` (import-smoke step comment)
- Docs run commands: `docs/operations/going-live.md:210,216,289,293`; `docs/operations/anti-rug-rollout.md:107,109,232,234`; `docs/DEVELOPMENT.md:30,34,57`; `docs/GETTING-STARTED.md:72,78,86-88`; `docs/CONFIGURATION.md:6`; `README.md:34,154,218,275,509,515,521,527,532,534`
- `.planning/STATE.md`: Operating Notes bot start / deliberate buy / never-boot note (line 126) and the AUD-BUY-001 note's deliberate-buy commands (line 122)

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] D-20 had to come before the entry move**
- **Found during:** Task 1 (the first move gate).
- **Issue:** after the move, mainEntry test (5) failed. It asserts that bot.ts's `import.meta.main` refusal names the entry's file, and that text said `src/main.ts`. D-28 says that refusal is deleted with D-20, not edited.
- **Fix:** I put the tree back file by file (no blanket reset) and committed the D-20 deletion and the test rewrite first. Then I ran the move again. Section 8's move order is guidance.
- **Commits:** `db5f517`, then `93bba70`.

**2. [Rule 2 - Correctness] The import-time order is kept during the app splits**
- **Found during:** Task 3 (the first shutdown split attempt, not committed).
- **Issue:** shutdown.ts took bot.ts's only named uses of `chain/chainStop.ts` and `infra/concurrency/exitManager.ts`. bot.ts imports the new module last, so those two `registerSingleton` modules, and everything after them, would load later. The evaluation-order check showed 18 new inversions, a boot-order change.
- **Fix:** a scratch `keeporder.cjs` re-adds a bare import at each dropped import's old position, as 27-12 did for `config/legacy.ts`. Every split then had to pass the evaluation-order check, which must show only the five package-only inversions 27-12 recorded. The shutdown split added three bare imports: chainStop, exitManager and twoStageShutdown (a pure module). Its commit message names only the first two.
- **Commits:** `271ec92`, `e28a535`, `4c8a26b`, `8b3e658`.

**3. [Rule 1 - Bug, test infrastructure; found 27-12 regression] spawnSites has failed since 9e9797e**
- **Found during:** Task 3 (the orchestrator move gate; I added spawnSites because the import-smoke probe changed).
- **Issue:** `test/unit/rails/spawnSites.test.ts` refuses `test/helpers/botModules.ts:90`'s `await import(specifier)`, because that file is not on `COMPUTED_IMPORT_FILES`. The line is from 27-12's bot view (`9e9797e`). 27-12's per-commit sets never ran this test. The W2 gate would have failed on it.
- **Fix:** the file joins the allow-list, with the reason that its specifiers come only from its own literal composition list. Only the computed-import check is relaxed for that file.
- **Severity (graded):** low, test infrastructure only. No src change.
- **Commit:** `2dce5ba`.

**4. [Rule 3] Red-proof rows repointed and retired (4 chore commits)**
- The rows whose find or replace text moved now name the new homes: main-imports-*, lock-import-main, grace-knob-ignored, boot-resume-order, preflight-imports-bot and main-imports-bot.
- The three failing rows whose code had already left bot.ts in 27-12 were repointed to the modules that hold that code: deliberate-not-armed, v3-fee-tier-dropped and buy-submit-outside-lock. They still fail the same way. bot-references-removed-fn followed the bot module through the codemod.
- D-20 retired bot-guard-not-first, bot-direct-start-does-not-refuse, guard-imports-config and guard-calls-console. bot-guard-not-first was one of the original 17 failing rows, so the manifest now ends at 16 failing rows, all pre-existing.

### Plan-text adaptations (binding rulings over plan text)

1. **Task order:** D-20 (Task 2 part 1) went before Task 1's move (deviation 1). The D-28 text commit followed the move.
2. **twoStageShutdown.ts:** the plan says to move `src/twoStageShutdown.ts` to app/. 27-PLACEMENT.md F7 (D-30) put it in `src/infra/`, and 27-05 already moved it there, so it does not move again.
3. **The last bot.ts piece is a move, not a split:** `move(27-13)` of the remaining four orchestrator statements (see key-decisions). Before it came a `test(27-13)` commit (twoStageSigint import) and a `refactor(27-13)` commit dropping bot.ts's re-exports (27-PLACEMENT.md 2.18), so the orchestrator carries no re-export.
4. **Import smoke and importProbe:** the plan says to remove src/bot.ts from the entry list. I kept the bot graph in the smoke instead: the entry became `src/app/orchestrator.ts` through the codemod, so no smoke coverage was lost.
5. **mainEntry (4):** this test already finds the entry, the floor, the env modules, the lock and the bot module by symbol, and it asserts what the plan describes. Its assertions are unchanged. Only (5) and (6) were rewritten, in the D-20 commit as Task 2 specifies.
6. **D-28 test set:** `test/unit/mainArgs.test.ts:67` also matches the usage line, so it changed in the same commit. `startCommandText.test.ts` asserts only the npm start rule and needed no change. Comment lines that give the start command changed in the same commit (OD-79's scope included them). Comments that cite code paths as history did not.
7. **Directory of fixtures:** the plan names three directEntry fixtures. Four were deleted (with `directEntryFixtureGuard`), plus `importMarker.ts`, which only those fixtures loaded (knip reported it unused). Their 7 ledger rows went too, none of them at audit_base_sha.
8. **README.md** is outside docs/, but its run commands and entry sentences changed in the docs commit (key-decisions).
9. **Test-run economy:** per commit I ran typecheck, vi-mock, census, the plan's named tests and check:smoke, plus single real-path pins for the moved code (listed per commit above). There was no full suite and no whole real-path family (the W2 gate is 27-14). The new red-proof rows were not run (D-02).
10. **`format:check` per commit:** each move and split ran prettier on the files it touched (the codemod does this itself), and `format:check` ran at the end.
11. **Task 2 acceptance grep:** apart from comment lines, `git grep -n "src/main.ts" -- src scripts` prints one line: `scripts/red-proof-conversions.ts:415` `ENTRY_TEST_4_BASE`. That is the test's title at the phase start, kept as the base title. It names no file to run or import.

**Total deviations:** 4 auto-fixed (1 order, 1 boot-order preservation, 1 pre-existing test-gate regression, 1 red-proof bookkeeping) and 11 plan-text adaptations. **Impact:** no trading behavior changed, no assertion or expected value changed except the D-20 rewrite and the D-28 text, the census is unchanged at every commit, and the boot order is unchanged.

## Issues Encountered / Follow-ups (recorded, not done here)

- **F-27-13-1 (low, tooling; for Phase 29 HYG-03):** `red-proof-conversions.ts --self-proof` used the deleted guard and its test (`MECHANISM_MUTANTS`, `GUARD_FILE`, `DIRECT_ENTRY_TEST`) as the mechanism proof's target, so that mode can no longer run. `--check-manifest` does not read those rows, and no CI step or test runs `--self-proof`. Retargeting it needs a mutation run, which D-02 rules out in this phase.
- **Stale text left as history:** these strings name old paths but nothing runs them. Phase 31 docs and Phase 29 hygiene can pick them up:
  - the base titles `ENTRY_TEST_4_BASE`, `ENTRY_TEST_5_BASE`, `ENTRY_TEST_6_BASE` and `D_RECORD_BASE`;
  - bot-references-removed-fn's recorded `messageIncludes` (`'src/bot.ts:6'`);
  - buyKillChild's failure messages;
  - test titles in mainArgs, singleton and botNodeFloor;
  - the description of deliberate-buy in `entryEnvFirst.test.ts:67`;
  - the import-smoke comments;
  - the `// src/main.ts` and `// src/guards/nodeFloor.ts` file headers;
  - README.md and docs architecture lines that cite old bot.ts code.
- **Ledger:** the codemod removed the BUY.json row of `src/main.ts`, which carried AUD-BUY-034 and AUD-BUY-035, because the file is not at audit_base_sha (the Phase 26 rule as 27-03 coded it). The findings' own records are unchanged, and the triage stage passes.

## Known Stubs

None. No stub at src/main.ts or src/bot.ts (D-ROLLBACK).

## Threat Flags

None. T-27-25 (load order) and T-27-26 (start instructions) are mitigated as planned. No package was installed (T-27-SC).

## User Setup Required

None. The next real start uses the new command above.

## Next Phase Readiness

- bot.ts and main.ts are gone, `src/app/` holds the composition root, and every operator-facing start reference names `src/app/main.ts`.
- The W2 gate (27-14) should run the full suite, the real-path and triage families (including the 4 fork files, typecheck-only here), the recordings, check:smoke and the fork suite.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*

## Self-Check: PASSED
