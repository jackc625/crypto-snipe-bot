# Phase 27: Placement, Split Map and Dependency Matrix (D-10)

**Status:** Approved by the operator on 2026-12-16 (D-27). The approved text is this document as committed in `8a562631`, with no changes; the later 27-04 commit only replaced this status line and added the ruling note under section 9. The section 9 sub-rulings are D-28 to D-36 in 27-CONTEXT.md (the recommended answer to every item; (d) answered in D-31).

**Measured at:** HEAD `e6feca55` on `phase-27-domain-restructure-runtime-seams`. `git diff --stat 73deafb9 HEAD -- src` prints nothing, so every `src/` fact below is also true at the phase base `73deafb9`. Node 26.15.0.

**Measurement commands (all read-only, run 2026-12-16):**

- `git ls-files 'src/*.ts'`: 92 files.
- `node scripts/check-sizes.ts --print`: per-file and per-function code lines (the 27-02 counter; AC-11/AC-13 counting). The 16 files over 400 and the 29 functions over 120 match RESEARCH exactly.
- `node node_modules/dependency-cruiser/bin/dependency-cruiser.mjs --config .dependency-cruiser.cjs --output-type json src scripts`: 135 modules and 460 dependencies today (131 and 453 at `73deafb9`; the difference is the 27-02 and 27-03 scripts, `src/` is unchanged).
- `node scripts/check-signing-census.ts --print`: 17 tx-signing sites (15 locked in `src/`, 2 unlocked in `scripts/recover-sell-ladys.ts`) and 1 message-signing site.
- `node scripts/move-module.ts <from> <to> --dry-run` (27-03) for each of the 66 planned moves: the reference counts in section 1.
- `git grep -n "registerSingleton("`: six registrations.
- A scratch TypeScript-AST analyzer (not committed; test tools get no permanent tests, D-02) that, for every oversized file, lists each top-level statement with its line span and its code-line count (using `codeLineFlags` from `scripts/check-sizes.ts`, so the counts are the gate's counts), the top-level names each statement references, and the writers of each module-level `let` and collection. Given a proposed grouping it reports each group's code lines, the edges between groups and any cycle. Every split in section 2 was run through it: no cycle, except where section 3 names a REFACTOR that removes one.
- A second scratch pass mapped all 1,135 post-restructure import edges (current dependency-cruiser edges plus each proposed module's own imports) onto the target domains and tested them against the section 6 matrix (6.5).

## How to read this document

- **MOVE**: the file is relocated with the 27-03 codemod (`git mv` plus every reference rewritten); its body does not change. **SPLIT**: top-level statements are cut out verbatim into new modules (the 27-03 split judge checks the statement and comment multisets). **REFACTOR**: a behavior-neutral code change in its own commit, judged by tests. **DEL**: deleted, with the reason. **NEW**: a module that does not exist today and is not cut from an existing file. **KEEP**: the file already sits in its domain folder; no commit touches its path (its import specifiers may still change when the files it imports move).
- **Surface** (section 5): the one path through which a split file's old exports stay reachable after the split. Importers and every `vi.mock` keep using it, so a mock still replaces exactly what it replaced before.
- **Fragment**: a module cut out of a split file. Only its own file's surface and sibling fragments import it (rule R-FRAGMENT, section 6).
- **Statement code lines** (section 2): the code lines of the statements a module receives. Import lines are not included; each new module adds its own (typically 3 to 30).
- Line numbers are today's lines in the original file.

## 0. Findings that differ from RESEARCH, ARCHITECTURE.md or the later plans' wording

Each finding below is measured. The ones that need the operator are in section 9. The rest are placement facts this document applies.

| # | Finding | Evidence | Where it is handled |
|---|---------|----------|---------------------|
| F1 | **The exit engine cannot be split without one late-bound seam.** 25 of its top-level statements (2,322 code lines) form one strongly connected call group: the monitor (`pollTick` → `pollExitStrategy`) enqueues sells, the worker runs `executeFullSell`, and the sell paths re-arm the monitor (`handleNonClosingExit`, `routinePausedSkip`, `rearmPollIfHeld` and `restoreHeldAfterReorg` call `resumeExitMonitor`/`startExitMonitor`). Any split into modules under 400 lines leaves an import cycle, and `.dependency-cruiser.cjs` `no-circular` (type-only and dynamic edges included) already blocks cycles. | Scratch SCC pass over `src/exitEngine.ts`; with those 5 call sites routed through a binding, the 21-module exit split has no cycle. | Section 3 (R1), section 9 (e) |
| F2 | **The identity test pins the Graph members to the registration homes.** `test/realpath/ordering/identity.test.ts:145` asserts `await mod.load()` is the same module object as `sc.graph.exitEngine` / `sc.graph.detector`, and `:120` asserts the file's base name (`exitEngine.ts`, `detector.ts`, ...). So `Graph.exitEngine` and `Graph.detector` cannot point at a new `exit/index.ts` or `anti-rug/index.ts` barrel (27-10 Task 1 and 27-11's must_haves say they would), and each registration home must keep its file name. | Read of `identity.test.ts:112-190`. The file is on the AC-47 baseline, so it can change only in move commits. | Sections 4 and 5, section 9 (f) |
| F3 | **No new domain-wide barrels.** A barrel that gathers several of today's separately mocked modules turns their separate `vi.mock` calls into one path, so a factory written for one module would remove the others' members. Each split file therefore keeps its own surface (section 5). With that rule, of the 211 `vi.mock`/`vi.doMock` calls that name a split module (or riskManager), none needs a factory change from a move or split except the 6 preflight factories in F6. The 25 `{ CONFIG }` mocks change only when CONFIG itself is removed (OD-63 work, 27-19), not because of a move. | Scratch AST scan of every `vi.mock`/`vi.doMock` naming one of these modules (5.2) | Section 5, section 9 (f) |
| F4 | **`newTokenAlert.ts` belongs in `execution/`, not `detection/`.** Its only callers are the snipe handlers (`bot.ts:2709`, `bot.ts:3172`), and it imports the honeypot types. In `detection/` it would need execution → detection and detection → safety edges, both forbidden. | dependency-cruiser importers; `src/newTokenAlert.ts:14` | Section 1, section 9 (c) |
| F5 | **The affordability gate lands in `execution/`, the check in `risk/`.** `enforceEntryExitAffordability` (bot.ts) calls `sanitizeReason` (safety), and risk → safety is forbidden. Six tests stub `checkEntryExitAffordability` while running the real gate, which only works if the two stay in different modules. | `bot.ts:1254-1296`; 5.2 | Section 2.1, section 9 (b) |
| F6 | **Six preflight mock factories cannot stay as they are.** botWiring, deliberateBuyArmMonitoring, exitFailedHeldResume, noDoubleBuyReconcile, snipeFailClean and inclusionReconciliation mock `src/preflight.ts` with `checkEntryExitAffordability`. The execution-side gate must import the check from `risk/` (execution → ops is forbidden), so these mocks stop intercepting it. Each file needs one extra `vi.mock` of `risk/affordability.ts`. | 5.2 | Section 9 (b) |
| F7 | **`twoStageShutdown.ts` goes to `infra/`, not `app/`.** The buy code asks "is the process shutting down" (`isShuttingDown`, read by 9 functions that land in execution). That reader must sit below execution, and it needs the `TwoStageShutdown` type. | Analyzer writer/reader lists; section 3 R2 | Sections 1 and 3 |
| F8 | **State leaves two guarded modules.** `registerSingleton` sits "beside the state it protects" (`src/guards/singleton.ts:59`). For the detector (`chainState`) and the exit engine (`exitWorker`) that is impossible under 400 lines with the identity-test constraints, so the guard call stays in the home and the state moves one module down. `nonceAuthority`'s `locks` map and `held` store stay guarded. | Sections 2.2, 2.3, 2.11 | Section 9 (g) |
| F9 | **`bloxroute.ts` stays just over 400 until a Wave 4 break-up.** The `BloxrouteMevStrategy` class is one 380-line statement, and the module keeps about 27 import lines. Not on the plan's list of over-400 homes. | check-sizes; 2.14 | Section 2.17 |
| F10 | **ARCHITECTURE.md §3's line ranges are from 2026-11-06 and no longer match.** `bot.ts` grew from about 2,361 to 7,013 physical lines. This document re-measures every range and does not use §3's numbers. `exitManager.ts` is not split (206 lines; the identity test needs its file name). `anti-rug/registry.ts` already exists (25-17). | check-sizes, read of §3 | Sections 1 and 2 |
| F11 | **`scripts/deliberate-buy.ts` is now a launcher.** It spawns `src/main.ts` and imports nothing from `src/`. ARCHITECTURE Pattern 3's "partial composition" example and D-21's reason both name it. The binding concern still holds for tests that load part of the graph. | `scripts/deliberate-buy.ts:27-46` | Section 7 |
| F12 | **The start-command text is also pinned by tests.** Besides the 3 alerts and the usage line, `test/realpath/globalRejection.test.ts:62`, `test/realpath/triage/AUD-DB-042.test.ts:159`, `test/realpath/triage/fixtures/notifierFailedAlert.ts:42` and `test/unit/startCommandText.test.ts` hold the `src/main.ts` text, so the text commit changes those expected strings too. No recording holds it. | `git grep` | Section 9 (a) |
| F13 | **The identity test imports all six guarded modules by path**, not five: nonceAuthority, exitManager, exitEngine, detector, registry and chainStop. | `identity.test.ts:47-96` | Section 4 |

## 1. Placement table

One row per file of `git ls-files 'src/*.ts'` (92). "Importers" are the domains of the modules that import the file after the restructure (for an importer that is itself split, the domains of the fragments that use it), from the dependency-cruiser graph plus the analyzer's per-fragment imports. The reason is the lowest domain all of them may import under the section 6 matrix. "Codemod references" is the dry-run count from `node scripts/move-module.ts <from> <to> --dry-run`: references rewritten, files touched and the number of `manual check:` lines (text that names the module inside a longer string, which the codemod lists for a hand edit in a follow-up commit, 27-03). The `src/main.ts` move's 17 manual checks are mostly the start-command text of section 9 (a).

Plans: 27-05 infra moves; 27-06 config, chain, safety, risk, submission and exit-leaf moves; 27-07 and 27-08 foundation splits; 27-10 exit; 27-11 anti-rug, ops and detection; 27-12 and 27-13 bot.ts and app.

**Completeness check** (kept here so any later reader can re-run it; it passes when it prints nothing):

```
P=.planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md; git ls-files 'src/*.ts' | while read -r f; do n=$(grep -cF "| $f |" "$P"); [ "$n" -eq 1 ] || echo "$f:$n"; done
```

| Current path | Target path | Kind | Plan | Reason | Codemod references (dry run) |
|---|---|---|---|---|---|
| src/alphaDrop.ts | `src/detection/alphaDrop.ts` | MOVE | 27-11 | importers: detection | 10 in 6 files |
| src/anti-rug/allowlist.ts | `src/anti-rug/allowlist.ts` | KEEP | - | importers: anti-rug, app. already in its domain folder | none (stays) |
| src/anti-rug/circuitBreaker.ts | `src/anti-rug/circuitBreaker.ts` | KEEP | - | importers: anti-rug, api, app, execution. already in its domain folder | none (stays) |
| src/anti-rug/detector.ts | `src/anti-rug/detector.ts` | SPLIT | 27-11 | importers: app, execution. registration home of `antiRugDetector`; never moves; stays the detector surface; 15 fragments extracted (2.3, 4) | - |
| src/anti-rug/dryRunOutcomes.ts | `src/anti-rug/dryRunOutcomes.ts` | KEEP | - | importers: anti-rug, app. already in its domain folder | none (stays) |
| src/anti-rug/events.ts | `src/anti-rug/events.ts` | KEEP | - | importers: anti-rug. already in its domain folder | none (stays) |
| src/anti-rug/exitTrigger.ts | `src/anti-rug/exitTrigger.ts` | KEEP | - | importers: anti-rug. already in its domain folder | none (stays) |
| src/anti-rug/health.ts | `src/anti-rug/health.ts` | KEEP | - | importers: anti-rug, api. already in its domain folder | none (stays) |
| src/anti-rug/lpBaseline.ts | `src/anti-rug/lpBaseline.ts` | KEEP | - | importers: anti-rug, app, execution. already in its domain folder | none (stays) |
| src/anti-rug/registry.ts | `src/anti-rug/registry.ts` | KEEP | - | importers: anti-rug, app, execution, exit. registration home of `antiRugRegistry`; already in its domain | none (stays) |
| src/anti-rug/types.ts | `src/anti-rug/types.ts` | KEEP | - | importers: anti-rug, chain. already in its domain folder | none (stays) |
| src/api/emergencyJob.ts | `src/api/emergencyJob.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/helpers/positions.ts | `src/api/helpers/positions.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/middleware/auth.ts | `src/api/middleware/auth.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/middleware/errorHandler.ts | `src/api/middleware/errorHandler.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/antiRug.ts | `src/api/routes/antiRug.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/auth.ts | `src/api/routes/auth.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/chains.ts | `src/api/routes/chains.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/controls.ts | `src/api/routes/controls.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/health.ts | `src/api/routes/health.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/positions.ts | `src/api/routes/positions.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/risk.ts | `src/api/routes/risk.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/routes/trades.ts | `src/api/routes/trades.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/api/server.ts | `src/api/server.ts` | KEEP | - | importers: app. already in its domain folder | none (stays) |
| src/api/ws/broadcaster.ts | `src/infra/broadcast.ts` | MOVE | 27-05 | importers: anti-rug, api, app, execution, infra. removes notifier/anti-rug -> api edges (R-API-LEAF) | 44 in 39 files; 1 manual |
| src/api/ws/handler.ts | `src/api/ws/handler.ts` | KEEP | - | importers: api. already in its domain folder | none (stays) |
| src/bot.ts | dissolved into 31 modules under `src/{infra,safety,execution,detection,app}/` (2.1) | SPLIT | 27-12, 27-13 | importers: app. dissolved into infra (botLog, escalate, shutdownState, providers/socketTypes), safety/liquidity, execution/* (incl. affordabilityGate), detection/{dexAlert,dexListener,httpPolling}, app/{orchestrator,boot,resumeExit,resumeAntiRug,shutdown}; the file is deleted by the split commit that empties it (AC-8); its `if (import.meta.main)` refusal is deleted with D-20 (27-13). See 2.1 | - |
| src/chainRegistry.ts | `src/chain/index.ts` | MOVE+SPLIT | 27-06, 27-07 | importers: anti-rug, api, app, chain, detection, execution, exit, infra, risk, safety, submission; 2 scripts. pure move to the chain surface path, then 27-07 extracts types, templates, allowlists, registry, context; index.ts ends a barrel of the old chainRegistry exports only | 119 in 83 files; 2 manual |
| src/chainStop.ts | `src/chain/chainStop.ts` | MOVE | 27-06 | importers: api, app, detection, execution. registration home of `chainStop`; importers api, detection (telegramListener), app: chain is below all three | 12 in 7 files |
| src/config.ts | `src/config/legacy.ts` | MOVE+SPLIT | 27-06, 27-07 | importers: execution, exit, infra. 27-07 extracts REQUIRED_ENV_VARS and its validator to config/requiredEnv.ts (442, statement blocker, replaced by the schema in 27-15); CONFIG removed by 27-19 (AC-28) | 55 in 37 files; 6 manual |
| src/env/load.ts | `src/config/load.ts` | MOVE | 27-06 | importers: 4 scripts only. import-time loader; deleted in 27-19 when config init replaces it (AC-22) | 9 in 8 files; 2 manual |
| src/env/loadEnv.ts | `src/config/loadEnv.ts` | MOVE | 27-06 | importers: config | 2 in 2 files; 1 manual |
| src/env/loadLegacyLogOrder.ts | `src/config/loadLegacyLogOrder.ts` | MOVE | 27-06 | importers: app; 5 scripts. import-time loader; deleted in 27-19 when config init replaces it (AC-22) | 10 in 9 files; 1 manual |
| src/exitEngine.ts | `src/exit/exitEngine.ts` | MOVE+SPLIT | 27-10 | importers: anti-rug, api, app, execution. registration home of `exitEngine` (identity.test.ts loads this path and compares it with Graph.exitEngine, line 145), so the whole file moves here first and stays the exit surface; the rest is extracted (2.2, 4) | 162 in 55 files |
| src/guards/directEntry.ts | DEL | DEL | 27-13 | no src importer. exists only to refuse `node src/bot.ts`; deleted with bot.ts (D-20), mainEntry tests 4-6 rewritten in the same plan | - |
| src/guards/epoch.ts | `src/infra/epoch.ts` | MOVE | 27-05 | importers: anti-rug, chain, exit, infra | 9 in 8 files |
| src/guards/nodeFloor.ts | `src/app/nodeFloor.ts` | MOVE | 27-13 | importers: app. imported only by the entry point; runs its Node check at import (section 7) | 3 in 2 files; 1 manual |
| src/guards/singleton.ts | `src/infra/singleton.ts` | MOVE | 27-05 | importers: anti-rug, chain, exit, infra | 6 in 6 files |
| src/main.ts | `src/app/main.ts` | MOVE | 27-13 | no src importer. the one entry point (AC-19); `import('./bot.ts')` re-targets to app/orchestrator.ts when bot.ts dissolves | 26 in 19 files; 17 manual |
| src/newTokenAlert.ts | `src/execution/newTokenAlert.ts` | MOVE | 27-11 | importers: execution. called only by the snipe handlers (bot.ts:2709, 3172), which land in execution; detection (RESEARCH) would need execution -> detection and detection -> safety edges, both forbidden (difference N4) | 3 in 3 files |
| src/preflight.ts | `src/ops/preflight/index.ts` | SPLIT+MOVE+SPLIT | 27-08, 27-11 | importers: app, execution; 1 scripts. 27-08 extracts checkWalletBalance (risk/walletFloor.ts), the affordability check (risk/affordability.ts) and the shared result types (risk/checkResult.ts) while the file is still at src/preflight.ts; 27-11 moves the rest here and extracts checks/runner; index.ts ends a barrel of the old preflight exports (risk members re-exported) | 97 in 31 files; 2 manual |
| src/riskManager.ts | `src/risk/riskManager.ts` | MOVE | 27-06 | importers: api, execution. 393 code lines: an init() added later may push it over 400 (watch at 27-1x) | 53 in 35 files |
| src/telegramListener.ts | `src/detection/telegramListener.ts` | MOVE | 27-11 | importers: app | 19 in 12 files |
| src/twoStageShutdown.ts | `src/infra/twoStageShutdown.ts` | MOVE | 27-05 | importers: app. pure state machine; infra/shutdownState.ts needs its TwoStageShutdown type after the 27-12 accessor REFACTOR, and infra cannot import app (RESEARCH said app/) | 5 in 3 files |
| src/utils/abis.ts | `src/infra/abis.ts` | MOVE | 27-05 | importers: anti-rug, app, detection, execution, exit, safety, submission; 1 scripts | 17 in 16 files |
| src/utils/amounts.ts | `src/infra/amounts.ts` | MOVE | 27-05 | importers: api, infra, risk | 8 in 7 files |
| src/utils/boundedRequest.ts | `src/infra/boundedRequest.ts` | MOVE | 27-05 | importers: anti-rug, detection, infra, safety, submission | 11 in 11 files |
| src/utils/db.ts | `src/infra/db/index.ts` | MOVE+SPLIT | 27-05, 27-07 | importers: anti-rug, api, app, chain, execution, exit, risk. pure move to the db surface path, then 27-07 extracts connection and 7 table modules; index.ts ends a barrel of the old db exports | 144 in 108 files; 34 manual |
| src/utils/dbPath.ts | `src/infra/db/dbPath.ts` | MOVE | 27-05 | importers: infra, ops; 4 scripts | 18 in 16 files; 1 manual |
| src/utils/dbSchema.ts | `src/infra/db/dbSchema.ts` | MOVE+SPLIT | 27-05, 27-07 | importers: infra, ops; 3 scripts. migrateSchemaSteps (417) keeps the module over 400 until its break-up; legacy upgrade extracted (2.12) | 36 in 35 files |
| src/utils/dbUpgrade.ts | `src/infra/db/dbUpgrade.ts` | MOVE | 27-05 | importers: 2 scripts only | 4 in 4 files; 1 manual |
| src/utils/envNumber.ts | `src/config/envNumber.ts` | MOVE+SPLIT | 27-06, 27-07 | importers: anti-rug, api, app, chain, config, detection, execution, exit, infra, ops, risk, safety, submission; 2 scripts. the env reader every layer uses (infra included, M1); split in 27-07; becomes the zod schema data source (27-15) | 41 in 33 files; 3 manual |
| src/utils/exitAbort.ts | `src/submission/exitAbort.ts` | MOVE | 27-06 | importers: exit, submission. importers txManager (submission) and exitBudget (exit) (RESEARCH A3) | 3 in 2 files |
| src/utils/exitBudget.ts | `src/exit/exitBudget.ts` | MOVE | 27-06 | importers: api, exit. importers exit (exitEngine) and api (emergencyJob); stays its own public exit module (not behind the exit surface, so exitEngine mocks never hide it) | 11 in 4 files |
| src/utils/exitManager.ts | `src/infra/concurrency/exitManager.ts` | MOVE | 27-05 | importers: anti-rug, api, app, execution, exit. registration home of `exitManager`; whole-file move, no split (206 lines) | 60 in 41 files |
| src/utils/exitWatchdog.ts | `src/app/exitWatchdog.ts` | MOVE | 27-13 | importers: app. importer bot.ts startMultiChainBot only (app); type import of the exit surface | 7 in 4 files |
| src/utils/honeypot/abi.ts | `src/safety/honeypot/abi.ts` | MOVE | 27-06 | importers: safety | 6 in 6 files |
| src/utils/honeypot/bytecodeScan.ts | `src/safety/honeypot/bytecodeScan.ts` | MOVE+SPLIT | 27-06, 27-08 | importers: execution | 17 in 13 files |
| src/utils/honeypot/checkerContract.ts | `src/safety/honeypot/checkerContract.ts` | MOVE | 27-06 | importers: safety | 20 in 8 files |
| src/utils/honeypot/index.ts | `src/safety/honeypot/index.ts` | MOVE | 27-06 | importers: execution | 16 in 11 files |
| src/utils/honeypot/sanitize.ts | `src/safety/honeypot/sanitize.ts` | MOVE | 27-06 | importers: api, execution, safety | 10 in 9 files |
| src/utils/honeypot/simulator.ts | `src/safety/honeypot/simulator.ts` | MOVE | 27-06 | importers: safety | 3 in 3 files |
| src/utils/honeypot/types.ts | `src/safety/honeypot/types.ts` | MOVE | 27-06 | importers: chain, execution, safety | 7 in 7 files |
| src/utils/logRange.ts | `src/infra/logRange.ts` | MOVE | 27-05 | importers: anti-rug, detection | 5 in 4 files |
| src/utils/logger.ts | `src/infra/logger.ts` | MOVE | 27-05 | importers: anti-rug, api, app, chain, config, detection, exit, infra, ops, risk, safety, submission; 4 scripts | 140 in 123 files; 4 manual |
| src/utils/mevStrategies/bloxroute.ts | `src/submission/mev/bloxroute.ts` | MOVE+SPLIT | 27-06, 27-08 | importers: submission | 19 in 7 files |
| src/utils/mevStrategies/flashbots.ts | `src/submission/mev/flashbots.ts` | MOVE+SPLIT | 27-06, 27-08 | importers: exit, submission | 34 in 13 files |
| src/utils/mevStrategies/passthrough.ts | `src/submission/mev/passthrough.ts` | MOVE | 27-06 | importers: submission | 18 in 6 files |
| src/utils/mevStrategies/reconciliation.ts | `src/submission/mev/reconciliation.ts` | MOVE+SPLIT | 27-06, 27-08 | importers: execution, exit, risk, submission | 72 in 36 files |
| src/utils/mevStrategies/types.ts | `src/submission/mev/types.ts` | MOVE | 27-06 | importers: execution, exit, risk, submission | 22 in 15 files |
| src/utils/minOut.ts | `src/submission/minOut.ts` | MOVE | 27-06 | importers: execution, exit. importers exit and execution: submission is the lowest shared domain (AC-3 shared floor helper) (RESEARCH A3) | 7 in 6 files |
| src/utils/nativeCurrency.ts | `src/chain/nativeCurrency.ts` | MOVE | 27-06 | importers: api, chain, risk | 4 in 4 files |
| src/utils/nonceAuthority.ts | `src/infra/concurrency/nonceAuthority.ts` | MOVE+SPLIT | 27-05, 27-08 | importers: api, app, execution, exit, infra, submission. registration home of `nonceAuthority`; keeps registerSingleton, `locks`, `held` and every function that reads them; types and the queue helpers extracted (2.11) | 91 in 59 files; 5 manual |
| src/utils/notifier.ts | `src/infra/notifier.ts` | MOVE | 27-05 | importers: anti-rug, app, chain, detection, execution, exit, infra, ops, submission | 90 in 74 files; 5 manual |
| src/utils/positionDex.ts | `src/chain/positionDex.ts` | MOVE | 27-06 | importers: api, app, execution, exit. importers exit, api, execution; reads the db (chain -> infra allowed, M3) (RESEARCH A3) | 9 in 7 files |
| src/utils/positionRef.ts | `src/chain/positionRef.ts` | MOVE | 27-06 | importers: anti-rug, api, app, execution, exit. importers anti-rug, exit, api, execution, app: chain is the lowest domain all of them may import (RESEARCH A3) | 13 in 10 files |
| src/utils/privateApproval.ts | `src/submission/privateApproval.ts` | MOVE | 27-06 | importers: execution, exit | 14 in 4 files |
| src/utils/processLock.ts | `src/infra/processLock.ts` | MOVE | 27-05 | importers: app; 2 scripts | 16 in 16 files; 7 manual |
| src/utils/provider.ts | `src/infra/providers/index.ts` | MOVE+SPLIT | 27-05, 27-08 | importers: anti-rug, app, chain, detection; 1 scripts. pure move to the providers surface; 27-08 extracts ChainWsOwner with its helpers to infra/providers/wsOwner.ts (682, statement blocker, REFACTOR 27-26) | 44 in 30 files; 2 manual |
| src/utils/receiptDecoder.ts | `src/submission/receiptDecoder.ts` | MOVE | 27-06 | importers: execution, exit | 22 in 19 files |
| src/utils/redact.ts | `src/infra/redact.ts` | MOVE | 27-05 | importers: infra, risk; 1 scripts | 7 in 7 files |
| src/utils/repoRoot.ts | `src/infra/repoRoot.ts` | MOVE | 27-05 | importers: infra; 3 scripts | 7 in 7 files |
| src/utils/safetyProviders/goplus.ts | `src/safety/providers/goplus.ts` | MOVE | 27-06 | importers: safety | 9 in 5 files; 1 manual |
| src/utils/safetyProviders/lockShare.ts | `src/safety/providers/lockShare.ts` | MOVE | 27-06 | importers: safety | 5 in 5 files |
| src/utils/safetyProviders/mudra.ts | `src/safety/providers/mudra.ts` | MOVE | 27-06 | importers: safety | 6 in 3 files; 1 manual |
| src/utils/safetyProviders/unicrypt.ts | `src/safety/providers/unicrypt.ts` | MOVE | 27-06 | importers: safety | 4 in 2 files |
| src/utils/telegramMarkdown.ts | `src/infra/telegramMarkdown.ts` | MOVE | 27-05 | importers: detection, exit, infra | 2 in 2 files |
| src/utils/tokenSafety.ts | `src/safety/tokenSafety.ts` | MOVE | 27-06 | importers: execution | 34 in 20 files |
| src/utils/txManager.ts | `src/submission/txManager.ts` | MOVE | 27-06 | importers: app, execution, exit, ops, submission | 69 in 51 files |
| src/utils/txSettle.ts | `src/submission/txSettle.ts` | MOVE+SPLIT | 27-06, 27-08 | importers: execution, exit, submission | 61 in 30 files |
| src/utils/walletNonceScan.ts | `src/submission/walletNonceScan.ts` | MOVE | 27-06 | importers: execution, exit. importers exit and execution (RESEARCH A3) | 2 in 2 files |
| src/utils/withTimeout.ts | `src/infra/withTimeout.ts` | MOVE | 27-05 | importers: anti-rug, exit, infra, safety, submission | 12 in 12 files |

**Domain totals after the restructure** (every module sections 1 to 3 name, `index.ts` surfaces and the R1 seam module included; 199 in all): infra 38, config 11, chain 10, safety 14, risk 4, submission 19, exit 24, anti-rug 24, execution 19, detection 5, ops 9, api 14, app 8. Modules later plans add are not counted (for example `src/infra/timers.ts`, `src/infra/initErrors.ts`, `src/config/schema/*`, the Wave 4 `.steps` modules).

## 2. Split map

### 2.0 Rules every split follows

1. A module receives exactly the top-level statements listed for it, verbatim (name, today's line span, statement code lines). Statements are never edited by a split; only import declarations, `export ... from` re-exports and the `export` keyword of a moved declaration change (the 27-03 split judge strips `export` and excludes imports).
2. **Extraction order is leaves first** (section 8 lists it per file). A fragment is extracted only after every fragment it imports, so an extracted module never imports the file it came from, and no commit has an import cycle (`check:cycles` already blocks in CI).
3. **The shared logger child moves once.** `const log = logger.child({ module: ... })` is one statement; it goes to the lowest module of its group (named below), and the other fragments import it. A split never adds a `logger.child` call (the judge counts statements; D-15 keeps the 35 module-level child calls).
4. **Each split file keeps one surface** (section 5): the kept module or `index.ts` re-exports exactly the old file's exports from its fragments.
5. **Fragments are private** (R-FRAGMENT, section 6). The exceptions are the cross-domain extractions (risk/ from preflight; infra, safety, execution, detection and app modules from bot.ts), which become ordinary public modules of their new domain.
6. A module that stays over 400 code lines is listed in 2.17 with the step that brings it under.
7. `.steps.ts` modules created by the Wave 4 break-ups are not listed here; their names follow the D-03 fence pattern (section 6.3).

### 2.1 `src/bot.ts` (4697 code lines; plan 27-12 (infra/safety/execution/detection pieces), 27-13 (app pieces))

- **`src/infra/botLog.ts`**: 1 statements, **1** statement code lines. Receives:
  `log` 179-179 (1)

- **`src/infra/escalate.ts`**: 5 statements, **25** statement code lines. Receives:
  `errText` 5258-5260 (3), `ALERT_ERROR_TEXT_MAX` 5263-5263 (1), `alertErrorText` 5276-5278 (3), `escalate` 5928-5936 (7), `contain` 5946-5957 (11)

- **`src/infra/shutdownState.ts`**: 2 statements, **7** statement code lines. Receives:
  `isShuttingDown` 6762-6764 (3), `beginControlledShutdown` 6770-6773 (4)

- **`src/infra/providers/socketTypes.ts`**: 1 statements, **5** statement code lines. Receives:
  `MintSocketProvider` 249-253 (5)

- **`src/safety/liquidity.ts`**: 7 statements, **131** statement code lines. Receives:
  `waitForLiquidity` 185-239 (46), `v3MintTopic` 242-242 (1), `mintTopic` 243-246 (4), `watchPoolMints` 265-294 (30), `V3PoolRef` 297-301 (5), `V3LiquidityVerdict` 304-308 (5), `v3LiquidityGate` 328-367 (40)

- **`src/execution/affordabilityGate.ts`**: 2 statements, **31** statement code lines. Receives:
  `BuyMode` 399-399 (1), `enforceEntryExitAffordability` 1254-1296 (30)

- **`src/execution/buyState.ts`**: 18 statements, **167** statement code lines. Receives:
  `inFlightBuys` 648-648 (1), `inFlightWaiters` 649-649 (1), `endInFlightBuy` 651-654 (4), `drainInFlightBuys` 657-664 (8), `reportInFlightBuysLeft` 666-672 (7), `buyClaims` 688-688 (1), `buyClaimKey` 690-692 (3), `claimBuy` 698-722 (20), `releaseBuyClaim` 724-726 (3), `BuyAttempt` 733-735 (3), `BuyHandlerOutcome` 747-747 (1), `BuySkipError` 948-973 (26), `refuseIfStoppedOrPaused` 987-996 (10), `refuseIfTokenHeld` 999-1009 (11), `isBuyPreempted` 1012-1014 (3), `reportBuyPreempted` 1022-1051 (27), `sleepMs` 1097-1099 (3), `holdWhileBuyCanLand` 5737-5771 (35)

- **`src/execution/submitBuy.ts`**: 5 statements, **151** statement code lines. Receives:
  `capBuyGasLimit` 413-425 (13), `cappedBuyBuilder` 434-446 (13), `takeoverAppendFailed` 455-484 (30), `submitBuyTx` 494-617 (83), `BuyIntentHandle` 623-636 (12)

- **`src/execution/buyFinality.ts`**: 8 statements, **143** statement code lines. Receives:
  `BUY_REORG_WATCH_MAX_MS` 1082-1082 (1), `BuyFinalityWatch` 1084-1095 (6), `skipIfNotWrappedNative` 1113-1123 (11), `skipBuyNoFloor` 1125-1132 (8), `buyFinalityWatch` 1134-1228 (95), `SNIPE_DEADLINE_SEC` 1231-1231 (1), `freshSnipeDeadline` 1232-1234 (3), `emitSnipeFailClean` 1314-1335 (18)

- **`src/execution/buyRecord.ts`**: 5 statements, **69** statement code lines. Receives:
  `BuyRecordInputs` 1478-1484 (7), `readBuyRecordInputs` 1486-1503 (18), `writeLandedBuy` 1511-1517 (7), `reportBuyRecordGaps` 1520-1538 (19), `recordBuyGas` 2485-2502 (18)

- **`src/execution/armPosition.ts`**: 3 statements, **80** statement code lines. Receives:
  `armPositionMonitoring` 1370-1427 (37), `approveAtBuy` 1439-1470 (32), `alertAntiRugNotArmed` 1545-1557 (11)

- **`src/execution/deliberateGuards.ts`**: 10 statements, **126** statement code lines. Receives:
  `DeliberateBuyRefused` 754-759 (6), `DeliberateRun` 766-770 (5), `deliberateHeldReason` 784-808 (25), `logDeliberateHeld` 811-833 (23), `DeliberateBuyAuthorization` 843-850 (8), `deliberateGuardState` 853-855 (3), `refuseDeliberateAtSign` 870-898 (28), `refuseDeliberateSignature` 904-913 (10), `refuseDeliberateAttempt` 923-934 (12), `refuseDeliberateIfHeld` 941-946 (6)

- **`src/execution/deliberateRecord.ts`**: 4 statements, **76** statement code lines. Receives:
  `deliberateFinality` 2346-2348 (3), `recordDeliberateBuy` 2355-2386 (31), `resolveDeliberatePair` 2392-2403 (12), `recordAndArmDeliberateBuy` 2435-2476 (30)

- **`src/execution/deliberateBuy.ts`**: 1 statements, **431** statement code lines (**over 400**, see 2.17). Receives:
  `deliberateBuyBody` 1724-2343 (431)

- **`src/execution/deliberateExecute.ts`**: 3 statements, **100** statement code lines. Receives:
  `executeDeliberateBuy` 1605-1624 (19), `settleDeliberateIntent` 1631-1640 (10), `deliberateOutcomeAfterError` 1652-1722 (71)

- **`src/execution/deliberateConfirm.ts`**: 10 statements, **283** statement code lines. Receives:
  `DeliberateBuyInstruction` 3972-3981 (6), `DeliberateBuyIo` 3987-3993 (5), `stdioDeliberateBuyIo` 3996-4026 (31), `DeliberateBuyGuardVerdict` 4032-4039 (7), `checkDeliberateBuyGuards` 4053-4076 (19), `releaseDeliberateHold` 4079-4083 (5), `DELIBERATE_GUARD_TEXT` 4086-4097 (12), `logDeliberateRefused` 4100-4108 (9), `confirmDeliberateBuy` 4121-4224 (103), `runDeliberateBuy` 4230-4324 (86)

- **`src/execution/snipeV2.ts`**: 2 statements, **261** statement code lines. Receives:
  `handleNewPairForChain` 2508-2529 (18), `snipeNewPair` 2531-2946 (243)

- **`src/execution/snipeV3.ts`**: 2 statements, **302** statement code lines. Receives:
  `handleNewV3PoolForChain` 2952-2977 (21), `snipeNewV3Pool` 2979-3408 (281)

- **`src/execution/intentCommon.ts`**: 15 statements, **117** statement code lines. Receives:
  `ERC20_TRANSFER_TOPIC` 4855-4855 (1), `intentAlerted` 4865-4865 (1), `IntentDecision` 4867-4873 (6), `alertOnce` 4875-4883 (9), `intentDex` 4890-4892 (3), `receivedInReceipt` 4895-4905 (11), `aboveDust` 4907-4917 (11), `recoveredTradeRow` 4919-4936 (18), `snapshotRecoveredBaseline` 4939-4954 (16), `intentFeeTier` 5280-5282 (3), `closedBuyRow` 5582-5584 (3), `readBuyGas` 5587-5594 (8), `sentInReceipt` 5648-5658 (11), `poolForTrade` 6186-6190 (5), `factoryPool` 6193-6203 (11)

- **`src/execution/intents.ts`**: 8 statements, **226** statement code lines. Receives:
  `intentsToWatch` 4858-4858 (1), `watchedIntents` 4860-4860 (1), `scanCursor` 4862-4862 (1), `unresolvedSince` 4863-4863 (1), `decideIntent` 4960-5145 (177), `reconcileBuyIntents` 5152-5172 (21), `startBuyIntentWatchers` 5175-5177 (3), `watchIntent` 5179-5199 (21)

- **`src/execution/intentArm.ts`**: 9 statements, **267** statement code lines. Receives:
  `LandedTruth` 5233-5242 (7), `IntentArmed` 5245-5252 (8), `intentArmed` 5254-5254 (1), `recordLandedIntent` 5290-5392 (98), `armUnderIntent` 5402-5452 (48), `seedReboundPosition` 5455-5459 (5), `rebindIntentPosition` 5462-5478 (17), `ensureArmedWithRetry` 5485-5540 (51), `onIntentPositionClosed` 5548-5579 (32)

- **`src/execution/closedRecords.ts`**: 5 statements, **109** statement code lines. Receives:
  `closedWriters` 5256-5256 (1), `ClosedRecords` 5596-5601 (6), `startClosedRecordWriter` 5608-5645 (38), `reconcileClosedBeforeRowIntents` 5665-5681 (17), `closedRecordsFromChain` 5683-5729 (47)

- **`src/execution/snipeOutcome.ts`**: 3 statements, **109** statement code lines. Receives:
  `SnipeErrorContext` 5774-5787 (11), `signedAttempts` 5794-5802 (9), `settleSnipeAfterError` 5808-5916 (89)

- **`src/detection/dexAlert.ts`**: 2 statements, **8** statement code lines. Receives:
  `dexWsSubscriberName` 3425-3427 (3), `dexAlertQuietly` 3430-3434 (5)

- **`src/detection/dexListener.ts`**: 4 statements, **214** statement code lines. Receives:
  `FactorySocketProvider` 3437-3440 (4), `watchFactoryEvents` 3461-3557 (95), `startDexListener` 3559-3582 (21), `dexWsSubscriber` 3585-3687 (94)

- **`src/detection/httpPolling.ts`**: 5 statements, **200** statement code lines. Receives:
  `FACTORY_EVALUATED_CAP` 3694-3694 (1), `boundedKeySet` 3697-3707 (11), `rescanFactoryLogs` 3716-3740 (23), `startHttpPollingListener` 3749-3756 (8), `createHttpPoller` 3780-3949 (157)

- **`src/app/orchestrator.ts`**: 4 statements, **138** statement code lines. Receives:
  `assertNoPassthroughChains` 4335-4347 (13), `startMultiChainBot` 4357-4553 (101), `failBootAfterResumeBegan` 4562-4577 (16), `installExitWatchdog` 6678-6687 (8)

- **`src/app/boot.ts`**: 2 statements, **165** statement code lines. Receives:
  `StartMultiChainBotOptions` 4350-4355 (4), `bootFromResume` 4580-4820 (161)

- **`src/app/resumeExit.ts`**: 4 statements, **150** statement code lines. Receives:
  `resumeMultiChainMonitoring` 5968-6084 (79), `rebaselineAlerted` 6171-6171 (1), `alertRebaselineOnce` 6173-6179 (7), `rebaselineAtRestart` 6214-6281 (63)

- **`src/app/resumeAntiRug.ts`**: 14 statements, **294** statement code lines. Receives:
  `ALLOWLIST_RECHECK_FIRST_MS` 6114-6114 (1), `ALLOWLIST_RECHECK_MAX_MS` 6115-6115 (1), `allowlistRechecks` 6116-6116 (1), `scheduleAllowlistRecheck` 6119-6129 (11), `recheckAllowlist` 6131-6168 (37), `ResumeAntiRugTrade` 6284-6293 (10), `resumeAntiRugPosition` 6303-6333 (24), `armResumedChain` 6340-6354 (12), `resumeArmedChains` 6357-6357 (1), `resumeArming` 6360-6360 (1), `retryEveryBlock` 6363-6366 (4), `retryResumedRegistration` 6384-6442 (55), `alertAndRetryResumedChainArm` 6451-6485 (35), `resumeAntiRugMonitoring` 6487-6644 (101)

- **`src/app/shutdown.ts`**: 15 statements, **179** statement code lines. Receives:
  `ShutdownResources` 6711-6718 (6), `BootShutdown` 6720-6724 (5), `bootShutdown` 6727-6727 (1), `ShutdownDrain` 6734-6737 (4), `shutdownDrains` 6738-6738 (1), `registerShutdownDrain` 6750-6756 (7), `SHUTDOWN_DRAIN_SHARE` 6759-6759 (1), `readSigintGraceMs` 6781-6783 (3), `skippedStage` 6785-6787 (3), `runShutdownCleanup` 6790-6898 (90), `onUnhandledRejection` 6910-6928 (17), `onUncaughtException` 6946-6967 (20), `installUnhandledRejectionHandler` 6969-6973 (4), `createBootShutdown` 6983-6995 (13), `initMultiChainShutdownHandler` 6997-7002 (4), `if (import.meta.main) { process.stderr.write( ` 7008-7013 (6)

### 2.2 `src/exitEngine.ts` (4534 code lines; plan 27-10)

- **`src/exit/log.ts`**: 2 statements, **11** statement code lines. Receives:
  `log` 98-98 (1), `alertNoWait` 1237-1246 (10)

- **`src/exit/config.ts`**: 6 statements, **55** statement code lines. Receives:
  `PartialTier` 104-107 (4), `ExitConfig` 109-120 (12), `tierTargetKey` 177-179 (3), `parsePartialSellTargets` 207-232 (17), `buildExitConfig` 237-255 (18), `exitConfig` 257-257 (1)

- **`src/exit/strategyMath.ts`**: 11 statements, **192** statement code lines. Receives:
  `ExitStateData` 122-174 (17), `ExitStateRow` 182-196 (15), `VolatilityTracker` 271-331 (49), `computeUrgencyMultiplier` 342-347 (6), `computeEffectiveTrailingPct` 353-363 (11), `getUnfilledTiers` 369-371 (3), `calculatePartialSellAmount` 378-381 (4), `stateRef` 384-386 (3), `serializeExitState` 392-430 (37), `deserializeExitState` 435-484 (40), `markTargetsCompleted` 4731-4737 (7)

- **`src/exit/pricing.ts`**: 4 statements, **88** statement code lines. Receives:
  `queryPrice` 496-526 (31), `probeAmountFor` 532-535 (4), `probePricePerToken` 544-577 (34), `boundedProbePrice` 2159-2177 (19)

- **`src/exit/sellPolicy.ts`**: 13 statements, **46** statement code lines. Receives:
  `FullSellReason` 953-953 (1), `isOperatorSellReason` 956-958 (3), `FullSellReport` 966-975 (7), `nonceLockOptsForExit` 996-1006 (9), `privateAttemptBudget` 1014-1018 (4), `emergencySlippagePct` 1050-1052 (3), `fallbackSlippagePct` 1061-1076 (7), `ANTIRUG_PRIVATE_MIN_OUT` 1101-1101 (1), `routineMaxFailures` 1999-2001 (3), `lockWaitEnded` 2329-2333 (5), `SELL_TX_DEADLINE_SEC` 2639-2639 (1), `PUBLIC_SELL_DEADLINE_SEC` 2641-2641 (1), `SELL_REORG_WATCH_MAX_MS` 2643-2643 (1)

- **`src/exit/attemptRecorder.ts`**: 6 statements, **186** statement code lines. Receives:
  `AttemptSigned` 4493-4500 (7), `privateSellSignedHook` 4513-4524 (12), `fallbackSellSignedHook` 4534-4539 (6), `EXIT_ATTEMPT_DEADLINE_MARGIN_SEC` 4542-4542 (1), `attemptCreatedBlock` 4545-4551 (7), `ExitAttemptRecorder` 4553-4728 (153)

- **`src/exit/sellTx.ts`**: 14 statements, **288** statement code lines. Receives:
  `buildV2SellTx` 594-620 (27), `buildV3SellTx` 629-659 (31), `ExitTakeover` 662-662 (1), `takeoverInput` 665-676 (12), `sendAsTakeover` 688-710 (21), `ExitPreemptedByAntiRug` 720-730 (11), `ExitSettleOpts` 733-738 (4), `exitLegForReason` 747-751 (3), `exitSettleLeg` 757-759 (3), `settleExitSend` 777-838 (60), `sendDueTakeover` 849-889 (40), `ensureApproval` 909-940 (25), `submitPrivateSell` 3109-3166 (45), `PrivateSellUpgrade` 3169-3175 (5)

- **`src/exit/liveState.ts`**: 12 statements, **45** statement code lines. Receives:
  `readOriginalTokenAmount` 2266-2277 (9), `liveExitStates` 2477-2477 (1), `closedMonitors` 2486-2486 (1), `markMonitorClosed` 2489-2492 (4), `monitorClosed` 2495-2497 (3), `persistMonitorState` 2504-2506 (3), `IntentSellRecord` 2509-2513 (4), `IntentPosition` 2515-2521 (5), `intentPositions` 2523-2523 (1), `registerIntentPosition` 2530-2532 (3), `liveExitState` 2535-2539 (4), `recordIntentSell` 2567-2573 (7)

- **`src/exit/sellFloor.ts`**: 18 statements, **203** statement code lines. Receives:
  `SellQuotePosition` 1104-1111 (7), `sellTaxAssumedLogged` 1114-1114 (1), `floorStateKey` 1116-1118 (3), `floorSellTaxBps` 1125-1144 (20), `sellQuoteForFloor` 1156-1186 (31), `routineExitSlippagePct` 1189-1191 (3), `RoutineFloor` 1193-1193 (1), `routineSellFloor` 1201-1211 (11), `emergencySellFloor` 1218-1229 (11), `noFloorStreaks` 1249-1249 (1), `nullQuoteAlertCount` 1251-1253 (3), `routineSellNotSent` 1261-1295 (35), `probeNullStreaks` 1302-1302 (1), `probeQuoteNull` 1309-1327 (19), `probeQuoteOk` 1330-1339 (10), `sellQuoteUsable` 1342-1351 (10), `forgetFloorState` 1354-1359 (6), `adoptFallbackUpgrade` 1368-1397 (30)

- **`src/exit/positionMemory.ts`**: 24 statements, **231** statement code lines. Receives:
  `computeDustThreshold` 2022-2029 (8), `positionDecimals` 2036-2036 (1), `positionDecimalsAlerted` 2038-2038 (1), `positionDecimalsKey` 2040-2043 (3), `forgetPositionDecimals` 2045-2052 (7), `readPositionDecimals` 2059-2084 (26), `probeDecimals` 2093-2093 (1), `readProbeDecimals` 2095-2112 (18), `usableBaseline` 2234-2236 (3), `dustThresholdFor` 2252-2259 (8), `routinePausedPositions` 2286-2286 (1), `pauseKey` 2288-2290 (3), `isRoutinePaused` 2293-2295 (3), `_positionMemoryForTesting` 2301-2307 (7), `_resetRoutinePauseForTesting` 2310-2313 (4), `nonClosingAlerted` 2322-2322 (1), `landedSaleEndsFailures` 2341-2354 (14), `privateMissAlert` 2364-2406 (43), `forgetNonClosingStreak` 2409-2411 (3), `teardownGenuineClose` 2420-2442 (18), `beginPendingClose` 2450-2459 (10), `rebindExitPosition` 2547-2564 (17), `teardownIntentClose` 2581-2603 (23), `stopMonitoringReorgedBuy` 2611-2618 (8)

- **`src/exit/publicFallbackV2.ts`**: 1 statements, **250** statement code lines. Receives:
  `executePublicFallbackSell` 1416-1715 (250)

- **`src/exit/publicFallbackV3.ts`**: 1 statements, **224** statement code lines. Receives:
  `executePublicFallbackSellV3` 1732-1970 (224)

- **`src/exit/reorg.ts`**: 9 statements, **127** statement code lines. Receives:
  `ReorgedSellState` 2645-2645 (1), `reorgedSellState` 2653-2664 (12), `settleReorgedSell` 2667-2675 (9), `sellRowForRemoval` 2683-2693 (11), `removedRowText` 2696-2698 (3), `logRemovedSellRow` 2701-2706 (6), `deleteRemovedSellRow` 2708-2715 (8), `restoreHeldAfterReorg` 2726-2789 (56), `restoreHeldOrAlert` 2797-2817 (21)

- **`src/exit/nonClosing.ts`**: 8 statements, **231** statement code lines. Receives:
  `NonClosingReason` 2823-2836 (12), `NonClosingPosition` 2839-2844 (6), `NonClosingOpts` 2846-2867 (6), `nonClosingAlertText` 2870-2905 (36), `handleNonClosingExit` 2925-3050 (112), `routinePausedSkip` 3059-3085 (27), `rearmPollIfHeld` 3384-3401 (18), `rearmPollOrAlert` 3408-3421 (14)

- **`src/exit/fullSell.ts`**: 5 statements, **866** statement code lines (**over 400**, see 2.17). Receives:
  `exitGiveUpMs` 1027-1041 (14), `executeFullSell` 3195-3310 (75), `antiRugHandoff` 3322-3340 (16), `antiRugHandoffBody` 3343-3381 (39), `fullSellLocked` 3424-4464 (722)

- **`src/exit/attemptRecord.ts`**: 6 statements, **207** statement code lines. Receives:
  `attemptTargets` 4740-4747 (8), `attemptRef` 4750-4752 (3), `ExitAttemptDecision` 4754-4754 (1), `receiptSoldToken` 4825-4834 (10), `recordAttemptFromChain` 4843-4981 (133), `closeRecordedSale` 4991-5043 (52)

- **`src/exit/attempts.ts`**: 10 statements, **237** statement code lines. Receives:
  `watchedExitAttempts` 4757-4757 (1), `exitAttemptUnresolvedSince` 4758-4758 (1), `exitAttemptScanCursor` 4763-4763 (1), `exitAttemptScanStart` 4774-4801 (28), `exitAttemptAlerted` 4802-4802 (1), `forgetExitAttemptState` 4809-4814 (6), `exitAttemptAlertOnce` 4816-4822 (7), `decideExitAttempt` 5049-5209 (137), `watchExitAttempt` 5212-5237 (26), `reconcileExitAttempts` 5245-5275 (29)

- **`src/exit/partialSell.ts`**: 1 statements, **417** statement code lines (**over 400**, see 2.17). Receives:
  `executePartialSell` 5589-6099 (417)

- **`src/exit/pollStrategy.ts`**: 7 statements, **245** statement code lines. Receives:
  `legacyTiersSuspended` 2127-2137 (11), `rebaselineLegacyState` 2139-2153 (15), `urgencyWithoutPrice` 2243-2249 (7), `dispatchPartialSell` 6128-6163 (32), `formatExitReason` 6169-6188 (19), `intentLogFields` 6207-6212 (4), `pollExitStrategy` 6214-6427 (157)

- **`src/exit/monitor.ts`**: 3 statements, **192** statement code lines. Receives:
  `pollTick` 2185-2231 (42), `startExitMonitor` 6444-6536 (68), `resumeExitMonitor` 6544-6643 (82)

- **`src/exit/worker.ts`**: 14 statements, **111** statement code lines. Receives:
  `ExitReason` 5326-5326 (1), `ExitWorkItem` 5329-5345 (12), `reasonRank` 5358-5371 (14), `SellExecutor` 5379-5379 (1), `ExitWatchdog` 5395-5395 (1), `identityWatchdog` 5397-5397 (1), `realSellExecutor` 5399-5400 (2), `ExitWorker` 5402-5534 (63), `exitWorker` 5537-5537 (1), `enqueueExit` 5548-5550 (3), `_setSellExecutorForTesting` 5553-5555 (3), `setExitWorkerWatchdog` 5565-5567 (3), `_setExitWatchdogForTesting` 5570-5572 (3), `_resetExitWorkerForTesting` 5575-5577 (3)

- **`src/exit/exitEngine.ts`**: 1 statements, **1** statement code lines. Receives:
  `registerSingleton('exitEngine', import.meta.filena` 5536-5536 (1)

### 2.3 `src/anti-rug/detector.ts` (2244 code lines; plan 27-11)

- **`src/anti-rug/detectorLog.ts`**: 2 statements, **11** statement code lines. Receives:
  `log` 119-119 (1), `alertQuietly` 1543-1552 (10)

- **`src/anti-rug/chainState.ts`**: 14 statements, **125** statement code lines. Receives:
  `DISCONNECT_ALERT_THRESHOLD_MS` 134-134 (1), `RECONNECT_FAILURE_ALERT_THRESHOLD` 141-141 (1), `HTTP_POLL_INTERVAL_MS` 148-148 (1), `HTTP_POLL_UNPROTECTED_FAILURES` 154-154 (1), `ChainAntiRugState` 168-222 (23), `chainState` 229-229 (1), `ensureChainState` 1177-1206 (30), `antiRugHealth` 1214-1240 (23), `broadcastAntiRugHealth` 1243-1256 (14), `socketHandle` 1259-1265 (7), `RugSocketProvider` 1385-1391 (7), `RugLogSubscription` 1394-1398 (4), `rugSocket` 1400-1403 (4), `rugSubscriptionLive` 1502-1509 (8)

- **`src/anti-rug/eventState.ts`**: 14 statements, **84** statement code lines. Receives:
  `V3_BURN_GRACE_BLOCKS` 245-245 (1), `V3_BURN_GRACE_BOUND_BLOCKS` 255-255 (1), `PendingV3Burn` 257-282 (11), `pendingV3Burn` 300-300 (1), `v3PositionKey` 309-312 (4), `RugEventHandle` 319-337 (8), `rugEventStates` 340-340 (1), `rugEventHandle` 345-376 (29), `sameLog` 411-413 (3), `pendingGates` 605-605 (1), `holdForGate` 607-615 (9), `releaseGateHold` 617-622 (6), `_clearPendingV3BurnForTesting` 887-889 (3), `_getPendingV3BurnForTesting` 897-902 (6)

- **`src/anti-rug/escape.ts`**: 6 statements, **168** statement code lines. Receives:
  `startAntiRugEscape` 625-659 (34), `attemptAntiRugEscape` 662-717 (54), `onEscapeBlock` 720-770 (50), `ensureEscapeTicker` 772-782 (11), `logEscapeTickerFailed` 784-793 (10), `_getPendingEscapeForTesting` 796-804 (9)

- **`src/anti-rug/checkpoints.ts`**: 9 statements, **62** statement code lines. Receives:
  `CheckpointState` 1715-1752 (12), `COVERAGE_OVERLAP_BLOCKS` 1755-1755 (1), `checkpoints` 1757-1757 (1), `checkpointFor` 1759-1777 (19), `persistedCheckpoint` 1780-1783 (4), `noteBootCheckpoint` 1786-1789 (4), `writeCheckpoint` 1791-1793 (3), `fullyEvaluatedThrough` 1796-1809 (12), `markInFlight` 1812-1817 (6)

- **`src/anti-rug/signals/rules.ts`**: 7 statements, **186** statement code lines. Receives:
  `decodeDestination` 2567-2596 (20), `evaluateV2Signals` 2603-2678 (51), `V3_SIGNAL3_MIN_VALUE_PCT` 2688-2688 (1), `v3Signal3ReferenceAmount` 2695-2699 (5), `v3NoLockSuppressionLogged` 2702-2702 (1), `noteV3NoLockSuppression` 2705-2713 (9), `evaluateV3Signals` 2724-2851 (99)

- **`src/anti-rug/signals/confirmGate.ts`**: 5 statements, **180** statement code lines. Receives:
  `scheduleConfirmBlocksGate` 2882-3042 (146), `offBlockQuietly` 3045-3051 (6), `blockListenerAlerted` 3054-3054 (1), `blockListenerFailed` 3057-3070 (14), `logEventAlreadyHandled` 3077-3089 (13)

- **`src/anti-rug/signals/evaluate.ts`**: 7 statements, **320** statement code lines. Receives:
  `ZERO_ADDRESS` 3092-3092 (1), `resolveV2Destination` 3105-3117 (13), `evaluateV2MultiSignal` 3119-3235 (103), `evaluateV3MultiSignal` 3247-3321 (67), `handleV3BurnArrival` 3331-3427 (65), `handleV3CollectArrival` 3434-3476 (36), `evaluateRugSignals` 3518-3559 (35)

- **`src/anti-rug/rugEvents.ts`**: 7 statements, **171** statement code lines. Receives:
  `rugEventTickers` 343-343 (1), `rugEventFor` 379-408 (30), `closeCompleteRugEvents` 432-482 (45), `logEventClosedSafe` 484-496 (13), `retryRugEvent` 504-571 (65), `ensureRugEventTicker` 573-585 (11), `logTickerFailed` 587-592 (6)

- **`src/anti-rug/dispatch.ts`**: 4 statements, **71** statement code lines. Receives:
  `evaluateRugSignalsShim` 822-822 (1), `_setEvaluateRugSignalsForTesting` 836-840 (5), `dispatchEvent` 2351-2445 (64), `evaluateRugSignalsShim = evaluateRugSignals;` 3565-3565 (1)

- **`src/anti-rug/subscription.ts`**: 4 statements, **154** statement code lines. Receives:
  `refreshRugLogSubscription` 1286-1375 (64), `sameRugFilter` 1378-1382 (5), `subscribeRugLogs` 1411-1467 (56), `dropRugSubscription` 1470-1499 (29)

- **`src/anti-rug/backfill.ts`**: 8 statements, **252** statement code lines. Receives:
  `advanceCheckpointFromLive` 1824-1882 (51), `rugLogsCovered` 1885-1895 (11), `onRugLogsUncovered` 1898-1936 (39), `backfillSinceLastSeen` 1956-1972 (17), `runBackfill` 1974-2088 (91), `backfillDone` 2090-2094 (5), `backfillFailed` 2097-2111 (15), `getLogsForBackfill` 2483-2505 (23)

- **`src/anti-rug/lifecycle.ts`**: 2 statements, **130** statement code lines. Receives:
  `ensureAntiRugWsSubscriber` 1516-1540 (24), `onAntiRugLifecycle` 1569-1687 (106)

- **`src/anti-rug/httpPoll.ts`**: 3 statements, **151** statement code lines. Receives:
  `startHttpPollingAntiRug` 2137-2269 (105), `noteHttpPollResult` 2277-2309 (33), `stopAntiRugHttpPollers` 2316-2328 (13)

- **`src/anti-rug/detector.ts`**: 5 statements, **145** statement code lines. Receives:
  `registerSingleton('antiRugDetector', import.meta.f` 228-228 (1), `_resetRegistryForTesting` 850-880 (21), `registerAntiRugPosition` 937-1028 (70), `startChainAntiRugListener` 1066-1170 (52), `bindAntiRugArm(registerAntiRugPosition);` 3571-3571 (1)

### 2.4 `src/utils/mevStrategies/reconciliation.ts` (1152 code lines; plan 27-08)

- **`src/submission/mev/reconcileConfig.ts`**: 11 statements, **81** statement code lines. Receives:
  `log` 348-348 (1), `specDefault` 355-359 (5), `MEV_RECONCILE_DEFAULTS` 361-384 (7), `ReconcileConfig` 576-601 (13), `ReconcileLogger` 734-738 (5), `ReconcileOutcome` 741-746 (5), `BroadcastHandle` 758-758 (1), `buildReconcileConfig` 793-834 (34), `sleep` 1885-1887 (3), `parseBoolDefaultTrue` 1889-1892 (4), `gweiToWei` 1895-1899 (3)

- **`src/submission/mev/gasMath.ts`**: 22 statements, **267** statement code lines. Receives:
  `FeeMarket` 56-56 (1), `FeeMarketUnavailableError` 59-67 (9), `GasPriceCeilingError` 73-87 (15), `gasPriceCeiling` 94-102 (9), `enforceGasPriceCeiling` 113-149 (37), `capFeeToCeiling` 155-158 (4), `capFeeToCeiling` 159-159 (1), `capFeeToCeiling` 160-167 (8), `publicFeeOverrides` 175-196 (20), `feeMarketBaseWei` 199-201 (3), `latestFeeMarket` 214-264 (51), `L1_FEE_ORACLES` 272-272 (1), `L1_FEE_ORACLE_ABI` 274-274 (1), `REPRESENTATIVE_SELL_ABI` 275-277 (3), `representativeSellTx` 284-299 (16), `exitL1FeeWei` 308-340 (32), `SELL_GAS_BASEFEE_BUFFER` 346-346 (1), `AffordabilityInputs` 853-874 (12), `AffordabilityResult` 876-883 (5), `PublicExitReserveInputs` 886-901 (7), `computePublicExitReserveWei` 919-929 (6), `computeAffordablePriorityFee` 941-984 (25)

- **`src/submission/mev/bids.ts`**: 17 statements, **115** statement code lines. Receives:
  `SubmitResult` 390-426 (10), `WaitErrorClass` 557-557 (1), `classifyWaitError` 559-574 (16), `AttemptContext` 603-620 (8), `attemptRequest` 629-641 (13), `FeeBid` 644-644 (1), `BidCeilings` 647-650 (4), `ReplacementBidResult` 652-653 (2), `REPLACEMENT_BUMP_NUM` 661-661 (1), `REPLACEMENT_BUMP_DEN` 662-662 (1), `bumped` 665-667 (3), `minBig` 669-669 (1), `maxBig` 670-670 (1), `replacementBid` 689-712 (24), `attemptBid` 719-731 (13), `freshNonce` 1132-1136 (5), `strategyHelperAlert` 1146-1156 (11)

- **`src/submission/mev/inclusion.ts`**: 6 statements, **211** statement code lines. Receives:
  `MAX_RECHECK_ROUNDS` 429-429 (1), `startInclusionRecheck` 447-543 (96), `reconcileInclusionBoundMs` 993-995 (3), `reconcileInclusion` 1017-1120 (73), `budgetExhaustedMessage` 1833-1839 (7), `resolveOutcome` 1846-1879 (31)

- **`src/submission/mev/reconciliation.ts`**: 1 statements, **469** statement code lines (**over 400**, see 2.17). Receives:
  `submitWithReconciliation` 1199-1830 (469)

### 2.5 `src/utils/db.ts` (1051 code lines; plan 27-07)

- **`src/infra/db/connection.ts`**: 19 statements, **83** statement code lines. Receives:
  `vitest` 14-14 (1), `repoRoot` 15-15 (1), `DB_PATH` 16-16 (1), `if (vitest) { // Src-layer tripwire (SAFE-02):` 18-27 (7), `db` 39-39 (1), `creatingTestDb` 40-40 (1), `db.pragma('journal_mode = WAL');` 43-43 (1), `db.pragma('synchronous = FULL');` 48-48 (1), `db.pragma('busy_timeout = 5000');` 50-50 (1), `if (creatingTestDb) { migrateSchema(db); r` 57-60 (4), `normalizeLegacyMainnetRows` 82-89 (6), `closeDb` 1101-1104 (4), `getDbFilePath` 1107-1109 (3), `forceWalCheckpoint` 1130-1132 (3), `DbOwnerResult` 1135-1138 (4), `WALLET_ADDRESS_RE` 1140-1140 (1), `ownerRefusal` 1142-1146 (5), `claimOrCheckDbOwner` 1162-1196 (35), `runInTransaction` 1580-1582 (3)

- **`src/infra/db/trades.ts`**: 17 statements, **71** statement code lines. Receives:
  `insertTradeStmt` 93-96 (4), `InsertTradeParams` 99-115 (17), `insertTrade` 121-125 (5), `updateTradeStatus` 127-129 (3), `updateTradeStatusById` 135-137 (3), `updateTradeBlockById` 139-141 (3), `getTradeById` 143-143 (1), `deleteTradeById` 149-151 (3), `makeIsTokenSnipedStmt` 165-169 (5), `isTokenSniped` 171-171 (1), `selectOpenBuyOfToken` 181-183 (3), `getOpenPositionCount` 368-368 (1), `setBuyGasWei` 372-374 (3), `getTradeIdForPendingToken` 920-922 (3), `getStaleTradesQuery` 931-931 (1), `getResumeExitMonitorTrades` 978-984 (7), `getResumeAntiRugTrades` 992-999 (8)

- **`src/infra/db/pnl.ts`**: 11 statements, **139** statement code lines. Receives:
  `RiskBuyRow` 199-214 (16), `RiskSellRow` 217-228 (12), `BUY_COLUMNS` 230-231 (2), `pnlBuyRows` 233-241 (9), `allBuyRows` 242-242 (1), `allSellSideRows` 244-247 (4), `sellSideByBuy` 250-263 (14), `RiskPosition` 266-269 (4), `positionsForRisk` 276-280 (5), `PnLResult` 282-311 (22), `getPnL` 314-363 (50)

- **`src/infra/db/exitState.ts`**: 14 statements, **129** statement code lines. Receives:
  `upsertExitStateStmt` 377-391 (15), `setPositionTokenUnits` 398-401 (4), `ExitStateParams` 403-425 (15), `upsertExitState` 427-442 (16), `rebaselineExitState` 448-453 (6), `getExitState` 458-458 (1), `markExitFailedHeld` 480-485 (6), `resetExitFailures` 491-496 (6), `deleteExitState` 498-498 (1), `insertZeroBalanceCloseRow` 509-512 (4), `sellSideAmountsOfBuy` 514-517 (4), `markExitStateClosedZeroBalance` 518-518 (1), `ZeroBalanceCloseResult` 520-527 (5), `closeZeroBalancePosition` 533-579 (45)

- **`src/infra/db/buyIntents.ts`**: 33 statements, **236** statement code lines. Receives:
  `BuyIntentState` 590-590 (1), `UNRESOLVED_INTENT_STATES` 592-592 (1), `ResolvedIntentState` 594-594 (1), `IntentSignedHash` 597-608 (8), `BuyIntentRow` 611-632 (22), `InsertBuyIntentParams` 635-647 (13), `insertBuyIntentStmt` 649-652 (4), `getBuyIntentStmt` 653-653 (1), `setIntentHashesStmt` 654-657 (4), `resolveBuyIntentStmt` 658-661 (4), `selectUnresolvedIntentsStmt` 662-664 (3), `insertBuyIntent` 667-683 (17), `parseIntentHashes` 686-690 (5), `ownIntentHashes` 696-698 (3), `appendIntentHash` 706-732 (27), `ResolveBuyIntentParams` 735-741 (7), `resolveBuyIntent` 744-754 (11), `selectUnresolvedIntents` 757-761 (5), `markIntentHeldStmt` 763-765 (3), `linkHeldIntentStmt` 766-768 (3), `insertTradeAndLinkIntent` 776-788 (10), `insertTradeAndHoldIntent` 796-806 (10), `getIntentPoolForTrade` 813-813 (1), `insertTradeInTransaction` 821-827 (7), `selectClosedBeforeRowIntentsStmt` 834-836 (3), `linkClosedIntentStmt` 837-839 (3), `setClosedBuyUnitsStmt` 840-842 (3), `linkSellRowStmt` 843-845 (3), `selectClosedBeforeRowIntents` 848-852 (5), `ClosedSellRecord` 855-858 (4), `writeClosedBeforeRowRecords` 868-904 (34), `resolveHeldIntentLanded` 907-911 (5), `getBuyIntent` 914-918 (5)

- **`src/infra/db/exitAttempts.ts`**: 30 statements, **169** statement code lines. Receives:
  `ExitAttemptKind` 1210-1210 (1), `ExitAttemptState` 1211-1211 (1), `ExitAttemptHash` 1214-1227 (9), `ExitAttemptRow` 1230-1244 (15), `UnresolvedExitAttempt` 1247-1250 (4), `insertExitAttemptStmt` 1252-1255 (4), `getExitAttemptStmt` 1256-1256 (1), `setExitAttemptHashesStmt` 1257-1257 (1), `resolveExitAttemptStmt` 1258-1260 (3), `markExitAttemptReorgedOutStmt` 1261-1263 (3), `selectUnresolvedExitAttemptsStmt` 1264-1270 (7), `countUnresolvedExitAttemptsForTradeStmt` 1271-1271 (1), `countUnresolvedExitAttemptsForIntentStmt` 1272-1272 (1), `selectAttemptsAtNonceStmt` 1273-1278 (6), `sellRowByHashStmt` 1279-1279 (1), `relinkExitAttemptsStmt` 1282-1282 (1), `parseExitAttemptHashes` 1285-1289 (5), `InsertExitAttemptParams` 1292-1301 (10), `insertExitAttempt` 1304-1318 (15), `appendExitAttemptHash` 1321-1331 (11), `resolveExitAttempt` 1334-1341 (8), `markExitAttemptReorgedOut` 1344-1346 (3), `getExitAttempt` 1348-1350 (3), `selectUnresolvedExitAttempts` 1352-1354 (3), `hasUnresolvedExitAttempt` 1357-1362 (6), `selectClosedTradeExitStatesStmt` 1370-1379 (10), `deleteClosedTradeExitStates` 1382-1388 (7), `selectOtherExitAttemptsOnChain` 1391-1393 (3), `sellRowIdByHash` 1396-1399 (4), `recordLandedExitSell` 1408-1429 (22)

- **`src/infra/db/antiRug.ts`**: 31 statements, **140** statement code lines. Receives:
  `upsertLpBaseline` 1010-1031 (22), `getLpBaseline` 1033-1033 (1), `deleteLpBaseline` 1035-1035 (1), `upsertChainState` 1041-1047 (7), `getChainState` 1049-1049 (1), `setAntirugDryRunStarted` 1090-1095 (6), `getAntirugDryRunStarted` 1097-1097 (1), `AntiRugBreakerRow` 1440-1445 (6), `upsertBreakerTripStmt` 1447-1450 (4), `updateBreakerEventsStmt` 1451-1453 (3), `resetBreakerStmt` 1454-1454 (1), `selectTrippedBreakersStmt` 1455-1457 (3), `getBreakerStmt` 1458-1458 (1), `recordBreakerTrip` 1461-1463 (3), `updateBreakerTripEvents` 1466-1468 (3), `recordBreakerReset` 1471-1473 (3), `selectTrippedBreakers` 1476-1478 (3), `getBreakerRow` 1481-1483 (3), `DryRunEventRow` 1494-1512 (19), `DryRunEventInsert` 1515-1530 (16), `insertDryRunEventStmt` 1532-1536 (5), `selectPendingDryRunEventsStmt` 1537-1539 (3), `writeDryRunOutcomeStmt` 1540-1542 (3), `selectDryRunEventsStmt` 1543-1543 (1), `selectBuyStatusStmt` 1544-1544 (1), `selectLastSellTimeStmt` 1545-1545 (1), `insertDryRunEvent` 1548-1551 (4), `selectPendingDryRunEvents` 1554-1556 (3), `writeDryRunOutcome` 1559-1561 (3), `selectDryRunEvents` 1564-1566 (3), `getDryRunPositionFacts` 1569-1574 (6)

- **`src/infra/db/controlState.ts`**: 6 statements, **6** statement code lines. Receives:
  `getPauseState` 1064-1064 (1), `setPauseState` 1065-1065 (1), `clearPauseState` 1066-1066 (1), `listChainStops` 1073-1073 (1), `insertChainStop` 1074-1074 (1), `deleteChainStop` 1075-1075 (1)

- **`src/infra/db/index.ts`**: 1 statements, **70** statement code lines. Receives:
  `export { db, runInTransaction, insertT` 1584-1669 (70)

### 2.6 `src/utils/envNumber.ts` (932 code lines; plan 27-07)

- **`src/config/envSpecs.ts`**: 5 statements, **330** statement code lines. Receives:
  `EnvNumberSpec` 32-51 (11), `ChainEnvNumberSpec` 54-56 (3), `CHAIN_PREFIXES` 71-71 (1), `ChainPrefix` 72-72 (1), `ENV_NUMBER_SPECS` 78-479 (314)

- **`src/config/chainEnvSpecs.ts`**: 1 statements, **216** statement code lines. Receives:
  `CHAIN_ENV_NUMBER_SPECS` 482-755 (216)

- **`src/config/envRules.ts`**: 10 statements, **65** statement code lines. Receives:
  `EnvRuleKey` 59-68 (7), `telegramListenerConfigured` 769-771 (3), `TELEGRAM_ALLOW_MODES` 774-774 (1), `TelegramAllowMode` 775-775 (1), `ENV_RULE_KEYS` 778-787 (10), `EnvRuleError` 790-801 (11), `listAllowed` 804-806 (3), `envRuleProblems` 814-832 (19), `assertEnvRules` 835-838 (4), `readTelegramAllowMode` 845-851 (6)

- **`src/config/envParse.ts`**: 14 statements, **95** statement code lines. Receives:
  `EnvNumberError` 854-873 (17), `INTEGER_RE` 875-875 (1), `DECIMAL_RE` 876-876 (1), `parseValue` 879-890 (12), `isUnset` 892-892 (1), `specFor` 894-898 (5), `readEnvNumber` 901-907 (7), `readOptionalEnvNumber` 910-920 (11), `readChainEnvNumber` 923-930 (8), `readChainEnvSetting` 938-954 (17), `GWEI_TEXT_RE` 960-960 (1), `gweiTextToWei` 963-967 (5), `weiToGweiText` 970-974 (5), `readChainGweiWei` 980-983 (4)

- **`src/config/crossKeyRules.ts`**: 8 statements, **91** statement code lines. Receives:
  `CrossKeyRule` 986-990 (4), `CROSS_KEY_RULES` 999-1024 (23), `crossKeyProblems` 1027-1036 (10), `GlobalCrossKeyRule` 1039-1043 (4), `EnvCrossKeyError` 1046-1055 (9), `effectiveValues` 1058-1065 (8), `GLOBAL_CROSS_KEY_RULES` 1074-1105 (25), `globalCrossKeyProblems` 1108-1115 (8)

- **`src/config/envNumber.ts`**: 9 statements, **135** statement code lines. Receives:
  `assertEnvNumbers` 1126-1137 (12), `DELETED_ENV_KEYS` 1148-1151 (4), `CONFIRM_SUFFIXES` 1154-1154 (1), `isSecretSettingName` 1161-1163 (3), `EnvProblem` 1165-1172 (5), `EnvEffectiveValue` 1174-1182 (7), `EnvProblems` 1184-1188 (5), `shownValue` 1190-1193 (4), `collectEnvProblems` 1213-1316 (94)

### 2.7 `src/utils/txSettle.ts` (771 code lines; plan 27-08)

- **`src/submission/settleTakeover.ts`**: 12 statements, **71** statement code lines. Receives:
  `SettleContext` 73-77 (5), `SentTransaction` 80-92 (13), `SettleOptions` 94-132 (12), `TAKEOVER_ELIGIBLE_OPS` 140-140 (1), `isTakeoverEligibleOp` 143-145 (3), `TakeoverPayload` 148-180 (14), `lentPayloads` 182-182 (1), `takeoverPayloadOf` 185-188 (4), `currentTakeover` 195-199 (5), `settleTakeover` 202-204 (3), `SettleOutcome` 207-222 (7), `publicTxWaitMs` 225-227 (3)

- **`src/submission/txSettle.ts`**: 13 statements, **671** statement code lines (**over 400**, see 2.17). Receives:
  `log` 70-70 (1), `MAX_SCAN_BLOCKS` 234-234 (1), `MAX_EMPTY_SCANS` 236-236 (1), `sameAddr` 238-238 (1), `bidOf` 240-245 (6), `gwei` 247-249 (3), `bidText` 251-253 (3), `higherBid` 256-265 (10), `nodeErrorText` 268-272 (5), `sleep` 274-279 (6), `bounded` 282-289 (8), `marketBid` 292-298 (7), `settleUnderLock` 306-1032 (619)

### 2.8 `src/utils/provider.ts` (741 code lines; plan 27-08 (non-class code), 27-26 (ChainWsOwner REFACTOR))

- **`src/infra/providers/wsOwner.ts`**: 23 statements, **682** statement code lines (**over 400**, see 2.17). Receives:
  `wsLog` 55-55 (1), `WsModule` 57-57 (1), `wsModuleCache` 58-58 (1), `wsModule` 65-71 (7), `WS_RECONNECT_BASE_MS` 74-74 (1), `WS_RECONNECT_MAX_MS` 75-75 (1), `WS_HEARTBEAT_INTERVAL_MS` 77-77 (1), `WS_HEALTH_MIN_STALE_MS` 82-82 (1), `WS_READY_STATE_OPEN` 84-84 (1), `wsReconnectDelayMs` 92-95 (4), `errText` 97-99 (3), `WsLifecycleEvent` 102-117 (7), `WsDetach` 120-120 (1), `WsSubscriber` 123-136 (7), `WsSubscriberState` 138-138 (1), `WsEntry` 140-153 (8), `HeartbeatSocket` 156-161 (6), `OpenOutcome` 163-163 (1), `ChainWsOwner` 189-914 (583), `subscribeHeads` 924-947 (24), `runDetach` 949-955 (7), `socketOf` 958-965 (8), `destroyQuietly` 967-973 (7)

- **`src/infra/providers/index.ts`**: 9 statements, **52** statement code lines. Receives:
  `httpProviders` 50-50 (1), `httpChainIds` 52-52 (1), `wsOwners` 54-54 (1), `getWsOwner` 976-983 (8), `LEGACY_NETWORK_CHAIN_IDS` 993-993 (1), `buildHttpProvider` 1000-1006 (7), `getProvider` 1017-1041 (25), `getWsProvider` 1048-1052 (5), `getWallet` 1058-1060 (3)

### 2.9 `src/chainRegistry.ts` (692 code lines; plan 27-07)

- **`src/chain/types.ts`**: 13 statements, **104** statement code lines. Receives:
  `DexConfigBase` 35-38 (4), `DexConfigV2` 40-43 (4), `DexConfigV3` 45-49 (5), `DexConfig` 51-51 (1), `SafetyApiConfig` 53-57 (5), `MevStrategyType` 59-59 (1), `GasConfig` 61-79 (9), `GasTemplate` 82-82 (1), `ChainConfig` 84-132 (26), `ChainContext` 134-148 (8), `ChainTemplate` 154-206 (34), `isDexV2` 1037-1039 (3), `isDexV3` 1041-1043 (3)

- **`src/chain/templates.ts`**: 1 statements, **225** statement code lines. Receives:
  `CHAIN_TEMPLATES` 212-461 (225)

- **`src/chain/allowlists.ts`**: 4 statements, **131** statement code lines. Receives:
  `DEAD_ADDRESS` 494-494 (1), `HARDCODED_V2_ALLOWLIST` 496-560 (65), `HARDCODED_V3_ALLOWLIST` 562-629 (40), `mergeAllowlist` 643-673 (25)

- **`src/chain/context.ts`**: 1 statements, **19** statement code lines. Receives:
  `createChainContext` 1010-1031 (19)

- **`src/chain/registry.ts`**: 10 statements, **205** statement code lines. Receives:
  `export type { HoneypotCheckerConfig };` 17-17 (1), `export type { AllowlistEntry, AntiRugConfig };` 27-27 (1), `log` 29-29 (1), `export { HARDCODED_V2_ALLOWLIST, HARDCODED_V3_ALLO` 633-633 (1), `VALID_CHAIN_NAMES` 676-676 (1), `assertTemplateDefault` 683-689 (7), `chainText` 692-697 (6), `chainDefaultChecked` 700-704 (5), `buildChainRegistry` 715-993 (179), `getEnabledChains` 1002-1004 (3)

### 2.10 `src/preflight.ts` (644 code lines; plan 27-08 (risk/ parts), 27-11 (ops/ parts))

- **`src/risk/checkResult.ts`**: 4 statements, **26** statement code lines. Receives:
  `PreflightChain` 87-90 (4), `PreflightRegistry` 98-98 (1), `errorText` 116-118 (3), `PreflightResult` 124-146 (18)

- **`src/risk/walletFloor.ts`**: 1 statements, **47** statement code lines. Receives:
  `checkWalletBalance` 204-259 (47)

- **`src/risk/affordability.ts`**: 10 statements, **106** statement code lines. Receives:
  `EXIT_GATE_SELL_GAS_BUFFER_DEFAULT` 171-171 (1), `DELIBERATE_BUY_GAS_BUFFER_DEFAULT` 179-179 (1), `EXIT_GATE_APPROVAL_GAS_LIMIT` 186-186 (1), `EXIT_GATE_DOC` 188-188 (1), `WorstCasePublicExitGasInputs` 267-277 (6), `computeWorstCasePublicExitGas` 299-305 (5), `parseExitGateBuffer` 311-313 (3), `parseDeliberateBuyBuffer` 317-319 (3), `readEntryFees` 331-336 (6), `checkEntryExitAffordability` 376-481 (79)

- **`src/ops/preflight/common.ts`**: 3 statements, **5** statement code lines. Receives:
  `getEnabledChains` 103-105 (3), `log` 107-107 (1), `REMEDIATION_DOC` 153-153 (1)

- **`src/ops/preflight/checks/rpc.ts`**: 2 statements, **53** statement code lines. Receives:
  `checkRpcChainId` 487-510 (21), `checkRpcBlockAge` 516-547 (32)

- **`src/ops/preflight/checks/mev.ts`**: 1 statements, **30** statement code lines. Receives:
  `checkMevHealth` 553-582 (30)

- **`src/ops/preflight/checks/checker.ts`**: 1 statements, **33** statement code lines. Receives:
  `checkHoneypotCheckerCode` 588-620 (33)

- **`src/ops/preflight/checks/antiRugGate.ts`**: 3 statements, **73** statement code lines. Receives:
  `SEVEN_DAYS_SEC` 152-152 (1), `ANTIRUG_DOC` 154-154 (1), `checkAntiRugLiveGate` 626-702 (71)

- **`src/ops/preflight/checks/crossEnv.ts`**: 2 statements, **84** statement code lines. Receives:
  `DASHBOARD_API_KEY_PLACEHOLDER` 161-161 (1), `validateCrossEnvRules` 708-818 (83)

- **`src/ops/preflight/checks/staleData.ts`**: 1 statements, **36** statement code lines. Receives:
  `checkStaleData` 834-879 (36)

- **`src/ops/preflight/runner.ts`**: 6 statements, **139** statement code lines. Receives:
  `printPreflightSummary` 885-898 (13), `pendingUpgradeNote` 905-907 (3), `staleCutoffSec` 910-912 (3), `preflightDbStep` 926-973 (48), `preflightDryRun` 988-1045 (42), `preflight` 1060-1098 (30)

### 2.11 `src/utils/nonceAuthority.ts` (636 code lines; plan 27-08)

- **`src/infra/concurrency/nonceLockTypes.ts`**: 19 statements, **126** statement code lines. Receives:
  `NonceLockLane` 73-73 (1), `NonceLockErrorCode` 75-75 (1), `WAIT_BOUND_KEY` 78-81 (4), `assertNonceLockBounds` 87-90 (4), `NonceLockError` 93-118 (21), `NonceLockOptions` 121-145 (7), `NonceLockTicket` 156-168 (5), `NonceTakeoverGrant` 176-184 (7), `NonceTakeoverResult` 187-187 (1), `NonceLockScope` 190-237 (11), `Holder` 239-251 (9), `RunHold` 262-266 (5), `GrantState` 269-275 (7), `YieldListener` 278-282 (5), `Waiter` 292-309 (13), `TicketState` 311-324 (7), `RUN_HOLD_BOUND_KEY` 327-327 (1), `WalletLock` 384-394 (7), `StuckWalletMark` 403-424 (10)

- **`src/infra/concurrency/nonceLockQueue.ts`**: 19 statements, **174** statement code lines. Receives:
  `log` 70-70 (1), `runTickets` 330-330 (1), `runOf` 333-335 (3), `promotedOp` 338-342 (5), `stuckWallets` 427-427 (1), `markWalletStuck` 430-433 (4), `clearWalletStuck` 436-438 (3), `getStuckWallets` 441-443 (3), `stuckNote` 446-450 (5), `lockKey` 457-463 (7), `idsOf` 466-469 (4), `alertSafely` 486-494 (9), `abortReason` 496-500 (5), `abortedError` 503-514 (12), `notifyYieldListeners` 517-525 (9), `dropYieldListeners` 528-530 (3), `unqueue` 533-538 (6), `enqueue` 567-650 (77), `grantTo` 763-779 (16)

- **`src/infra/concurrency/nonceAuthority.ts`**: 18 statements, **330** statement code lines. Receives:
  `registerSingleton('nonceAuthority', import.meta.fi` 68-68 (1), `createNonceLockTicket` 345-382 (37), `locks` 472-472 (1), `held` 474-474 (1), `lockFor` 476-483 (8), `acquire` 546-560 (13), `release` 662-677 (16), `dispatchFree` 684-692 (9), `holdForRun` 703-734 (32), `endRunHold` 737-756 (20), `finishTakerTurn` 788-822 (35), `lendToPriorityFor` 825-865 (39), `stepAsideFor` 868-887 (19), `withNonceLock` 913-974 (51), `currentNonceLockScope` 986-1014 (29), `nonceLockHolderOp` 1020-1022 (3), `ticketLockWait` 1030-1035 (6), `_resetNonceChainsForTesting` 1042-1051 (10)

### 2.12 `src/utils/dbSchema.ts` (512 code lines; plan 27-07)

- **`src/infra/db/legacyDataUpgrade.ts`**: 7 statements, **83** statement code lines. Receives:
  `LEGACY_JSON_STATE_FILE` 744-744 (1), `pendingLegacyItems` 752-761 (10), `LegacyUpgradeResult` 763-776 (6), `LegacyJsonUnreadableError` 779-787 (9), `runLegacyDataUpgrade` 797-852 (49), `finishLegacyJsonRename` 855-859 (5), `normalizeLegacyMainnetRowsOn` 862-864 (3)

- **`src/infra/db/dbSchema.ts`**: 4 statements, **424** statement code lines (**over 400**, see 2.17). Receives:
  `CURRENT_SCHEMA_VERSION` 14-14 (1), `migrateSchema` 24-26 (3), `stampUserVersion` 29-31 (3), `migrateSchemaSteps` 33-728 (417)

### 2.13 `src/config.ts` (493 code lines; plan 27-07)

- **`src/config/requiredEnv.ts`**: 4 statements, **442** statement code lines (**over 400**, see 2.17). Receives:
  `EnvVarSpec` 6-10 (5), `REQUIRED_ENV_VARS` 12-528 (424), `validateEnvVars` 530-541 (12), `validateEnvVars();` 543-543 (1)

- **`src/config/legacy.ts`**: 7 statements, **49** statement code lines. Receives:
  `rpc` 548-552 (5), `SupportedNetwork` 554-554 (1), `networkInput` 557-557 (1), `validNetworks` 558-558 (1), `if (!validNetworks.includes(networkInput)) { l` 559-562 (4), `trailingMaxChecked` 571-578 (8), `CONFIG` 582-626 (29)

### 2.14 `src/utils/mevStrategies/bloxroute.ts` (458 code lines; plan 27-08)

- **`src/submission/mev/bloxrouteCancel.ts`**: 2 statements, **51** statement code lines. Receives:
  `log` 44-44 (1), `cancelOnSigned` 59-108 (50)

- **`src/submission/mev/bloxroute.ts`**: 1 statements, **380** statement code lines. Receives:
  `BloxrouteMevStrategy` 110-636 (380)

### 2.15 `src/utils/mevStrategies/flashbots.ts` (438 code lines; plan 27-08)

- **`src/submission/mev/flashbotsBundle.ts`**: 8 statements, **63** statement code lines. Receives:
  `log` 43-43 (1), `HeadWaitEnd` 46-46 (1), `waitForHead` 59-75 (17), `waitPastTargetBlock` 84-91 (8), `DEFAULT_MEV_BUILDERS` 98-99 (2), `parseBuilders` 104-112 (8), `bundleTargetBlocks` 122-124 (3), `rawSendBundle` 144-168 (23)

- **`src/submission/mev/flashbots.ts`**: 1 statements, **350** statement code lines. Receives:
  `FlashbotsMevStrategy` 170-754 (350)

### 2.16 `src/utils/honeypot/bytecodeScan.ts` (413 code lines; plan 27-08)

- **`src/safety/honeypot/proxyProof.ts`**: 15 statements, **260** statement code lines. Receives:
  `EIP1967_IMPLEMENTATION_SLOT` 85-85 (1), `bareHex` 106-109 (4), `TERMINATORS` 126-126 (1), `AbstractWord` 153-153 (1), `WORD_MOD` 155-155 (1), `ADDRESS_MASK` 156-156 (1), `IMPLEMENTATION_SLOT_WORD` 157-157 (1), `PROOF_STEP_BUDGET` 159-159 (1), `UNKNOWN` 160-160 (1), `PLAIN_EFFECTS` 166-225 (60), `HALTS` 228-228 (1), `jumpDestinations` 231-240 (10), `modPow` 243-251 (9), `foldBinary` 254-287 (34), `delegatesOnlyToImplementationSlot` 306-442 (134)

- **`src/safety/honeypot/bytecodeScan.ts`**: 14 statements, **151** statement code lines. Receives:
  `MUTABLE_SELECTORS` 62-82 (21), `EIP1967_ADMIN_SLOT` 88-88 (1), `EIP1967_BEACON_SLOT` 91-91 (1), `UUPS_UPGRADE_SELECTORS` 94-94 (1), `BEACON_IMPLEMENTATION_CALL` 97-97 (1), `EIP1167_FORMS` 100-103 (4), `eip1167Implementation` 115-123 (9), `hasDelegatecall` 137-150 (14), `slotAddress` 445-447 (3), `push4Operands` 454-474 (21), `setterHits` 477-480 (4), `MutableScanResult` 492-495 (4), `ProxyKind` 498-498 (1), `isMutableTokenForChain` 531-606 (66)

### 2.17 Modules that stay over 400 code lines until a later step

The SPEC lets the 400-line check block only at the end of the decomposition wave (D-01). Until then these modules are over 400; every other module above is under 400 including its imports.

| Module | Statement code lines | Why it cannot be smaller now | Step that brings it under 400 |
|---|---:|---|---|
| `src/exit/fullSell.ts` | 866 | `fullSellLocked` (722) is one statement | `fullSellLocked` break-up, 27-29 |
| `src/infra/providers/wsOwner.ts` | 682 | `ChainWsOwner` class (583) is one statement (statement blocker) | REFACTOR (class decomposition), 27-26 |
| `src/submission/txSettle.ts` | 671 | `settleUnderLock` (619) | `settleUnderLock` break-up, 27-27 |
| `src/submission/mev/reconciliation.ts` | 469 | `submitWithReconciliation` (469) | break-up, 27-27 |
| `src/config/requiredEnv.ts` | 442 | `REQUIRED_ENV_VARS` (424) is one array literal (statement blocker) | replaced by the schema parts, 27-15 |
| `src/execution/deliberateBuy.ts` | 431 | `deliberateBuyBody` (431) | break-up, 27-32 (the public leg goes to its own module, 6.3) |
| `src/infra/db/dbSchema.ts` | 424 | `migrateSchemaSteps` (417) | break-up, 27-25 |
| `src/exit/partialSell.ts` | 417 | `executePartialSell` (417) | break-up, 27-30 |
| `src/submission/mev/bloxroute.ts` | 380 (+ about 27 import lines) | the `BloxrouteMevStrategy` class (380) is one statement | the Bloxroute method break-ups, 27-28 Task 3 (F9) |

Near the limit (under 400 now, watch when a later plan adds code): `src/submission/mev/flashbots.ts` (350 + about 22 import lines), `src/config/envSpecs.ts` (330), `src/risk/riskManager.ts` (393, unchanged; an `init()` may push it over).

### 2.18 Notes per split

- **bot.ts (2.1).** Nothing stays: the split commit that empties `bot.ts` deletes it (AC-8). Its two `export ... from` lines (`makeExitWatchdog`, `createTwoStageShutdown` and their types) go away with it; their importers (tests only) re-target to `src/app/exitWatchdog.ts` and `src/infra/twoStageShutdown.ts`. The `if (import.meta.main)` refusal (7008-7013) is deleted with `src/guards/directEntry.ts` (D-20, 27-13), not moved. `MintSocketProvider` goes to `src/infra/providers/socketTypes.ts` because both `safety/liquidity.ts` (`watchPoolMints`) and `detection/dexListener.ts` (`FactorySocketProvider extends MintSocketProvider`) use it, and neither may import the other. `isShuttingDown`/`beginControlledShutdown` go to `src/infra/shutdownState.ts` after REFACTOR R2 (section 3). `src/infra/botLog.ts` holds the one `log` child (`module: 'bot'`) that execution, detection and app pieces share. The direction from the app pieces to the others is one-way (2.0 rule 2; section 8 gives the order).
- **exitEngine.ts (2.2).** The whole file first moves to `src/exit/exitEngine.ts` (27-10). The splits leave it with only `registerSingleton('exitEngine', ...)` plus named re-exports of every old `exitEngine.ts` export (it is the exit surface, section 5). The worker state (`ExitWorker`, `exitWorker`, `enqueueExit` and their seams) goes to `src/exit/worker.ts`. One NEW module, `src/exit/monitorArm.ts`, comes from REFACTOR R1 (the late-bound monitor re-arm; section 3, section 9 (e)).
- **detector.ts (2.3).** Never moves. It keeps `registerSingleton('antiRugDetector', ...)`, `registerAntiRugPosition`, `startChainAntiRugListener`, `_resetRegistryForTesting` and `bindAntiRugArm(registerAntiRugPosition)`, plus named re-exports of every other old detector export (it is the detector surface; `_setEvaluateRugSignalsForTesting` is re-exported from `dispatch.ts`). It imports every fragment and no fragment imports it.
- **db.ts (2.5).** The whole file first moves to `src/infra/db/index.ts` (27-05), so all 65 db mocks re-target in that one move commit. The splits leave `index.ts` as a barrel of the old export list (the 70-line `export { ... }` at 1584-1669 becomes `export { ... } from` lines). `index.ts` imports the fragments in their old file order, so the connection opens and the pragmas run before any statement is prepared, as today. The statements may be prepared in a slightly different order across tables; `prepare` writes nothing to the database, so this is not observable. D-08/D-16 later move the opening into `initDb()`.
- **chainRegistry.ts (2.9), preflight.ts (2.10), provider.ts (2.8).** Same pattern as db: pure move to the `index.ts` surface first, then extraction (preflight's risk parts are extracted at the old path in 27-08, before the 27-11 move). `chain/index.ts` re-exports only the old `chainRegistry.ts` exports, never `chainStop`, `positionRef`, `positionDex` or `nativeCurrency`. Gathering them there would create a cycle: `infra/notifier.ts` imports the `ChainContext` type from the chain surface, and `chain/positionDex.ts` imports the notifier (type-only edges count as cycle edges).
- **nonceAuthority.ts (2.11).** `locks`, `held` and every function that reads them (`withNonceLock`, `currentNonceLockScope`, `createNonceLockTicket`, `acquire`, `release`, ...) stay with `registerSingleton` (D-NONCE-AUTHORITY-ALL). The types and the queue helpers (`enqueue`, `runTickets`, `stuckWallets`) move down. The D-03 token change (27-23) lands in the kept module.
- **config.ts (2.13).** `src/config/legacy.ts` imports `./requiredEnv.ts`, so `validateEnvVars()` still runs before the network check and `CONFIG`, in today's order. Both shrink or disappear with the OD-63 work (27-15 to 27-19).
- **flashbots.ts and bloxroute.ts (2.14, 2.15).** The class stays; the module-level helpers (and the shared `log`) move to `flashbotsBundle.ts`/`bloxrouteCancel.ts`. The message-signing call (`rawSendBundle`, census SIG-063) moves to `flashbotsBundle.ts`. It is message signing, not transaction signing, so it is outside the D-23 signer set (6.3).

## 3. State ownership (ARCHITECTURE Pattern 2)

**Rules.**

- A module-level `let` must end in the module that holds every statement assigning it, because an importer cannot assign an imported binding (RESEARCH Pattern 2, "What a split cannot do"). Where a split would separate a `let` from an assigner, an accessor is added first, in a REFACTOR commit inside the original file.
- A module-level collection (`Map`, `Set`, `WeakMap`, `WeakSet`, array, `AsyncLocalStorage`, a class instance) lands in one owner module, together with its main writers. Other fragments of the same original file may still call its methods (`.set`, `.delete`, `.clear`). That compiles and behaves exactly as today, and it is listed below as "other mutators". Section 9 (h) asks whether to keep this, or to add accessor functions in REFACTOR commits for every such collection first.
- Every `_...ForTesting` seam lands with the state it touches, so a test seam still mutates the binding production reads.

**`let` bindings (all accounted for).**

| `let` | Today | Owner after the split | Assigners | Action |
|---|---|---|---|---|
| `v3MintTopic` | `bot.ts:242` | `src/safety/liquidity.ts` | `mintTopic` (same module) | none |
| `bootShutdown` | `bot.ts:6727` | `src/app/shutdown.ts` | `createBootShutdown` (same module) | **R2**: `isShuttingDown` and `beginControlledShutdown` read it, and they must sit in infra (9 execution functions call them). See R2 below |
| `evaluateRugSignalsShim` | `detector.ts:822` | `src/anti-rug/dispatch.ts` | `_setEvaluateRugSignalsForTesting`, the initializer at 3565 (both move with it); its reader `dispatchEvent` moves with it too | none; `detector.ts` re-exports the setter |
| `wsModuleCache` | `provider.ts:58` | `src/infra/providers/wsOwner.ts` | `wsModule` (same module) | none |

**REFACTORs that must land before the splits that need them (the only two):**

- **R1, the exit monitor re-arm seam (27-10, a `refactor(27-10):` commit in the moved `src/exit/exitEngine.ts`, before the first extraction).** It adds a late-bound re-arm, mirroring 25-17's `bindAntiRugArm`. A `let` binding holds `{ resumeExitMonitor, startExitMonitor }` and is set by one `bindExitMonitorArm(...)` call at the end of the monitor code, run at load. The five call sites (`restoreHeldAfterReorg` ×2, `handleNonClosingExit`, `routinePausedSkip`, `rearmPollIfHeld`) call through it. If nothing is bound, it fails loudly with a named error (`EXIT_MONITOR_ARM_UNBOUND`) that reaches each call site's existing error path; it never silently does nothing. After the splits, the binding lives in `src/exit/monitorArm.ts` (NEW), the bind call in `src/exit/monitor.ts`, and every importer of the exit surface loads the monitor, so production is always bound. The bind call joins the named import-time exceptions (section 7). This is needed because of F1; the operator chooses at 9 (e).
- **R2, the shutdown-machine accessor (27-12, a `refactor(27-12):` commit in `bot.ts`, before `src/infra/shutdownState.ts` is extracted).** Add `let shutdownMachine: TwoStageShutdown | null` with a setter next to `bootShutdown`. `createBootShutdown` calls the setter with the same `machine` it stores in `bootShutdown`, and `isShuttingDown`/`beginControlledShutdown` read `shutdownMachine` (today they read `bootShutdown?.machine`; it is the same object, set at the same moment). Then `shutdownMachine`, its setter and the two readers move to `src/infra/shutdownState.ts`, and `bootShutdown` stays in `src/app/shutdown.ts`. Without R2, `infra/shutdownState.ts` and `app/shutdown.ts` import each other (the analyzer's only remaining bot.ts cycle).

**Collections and seams per split file** (owner first; "other mutators" are fragments of the same original file that call methods on it).

| State (today's file) | Owner module | Writers in the owner | Other mutators | Seams with it |
|---|---|---|---|---|
| `inFlightBuys` Set, `inFlightWaiters` array (bot) | `src/execution/buyState.ts` | `endInFlightBuy`, `drainInFlightBuys` | `submitBuyTx` (submitBuy.ts), `deliberateBuyBody` (deliberateBuy.ts) | - |
| `buyClaims` Set (bot) | `src/execution/buyState.ts` | `claimBuy`, `releaseBuyClaim` | - | - |
| `intentsToWatch` array, `watchedIntents` Set, `scanCursor`, `unresolvedSince` Maps (bot) | `src/execution/intents.ts` | `reconcileBuyIntents`, `startBuyIntentWatchers`, `watchIntent`, `decideIntent` | - | - |
| `intentAlerted` Map (bot) | `src/execution/intentCommon.ts` | `alertOnce` | - | - |
| `intentArmed` Map (bot) | `src/execution/intentArm.ts` | `armUnderIntent`, `rebindIntentPosition`, `onIntentPositionClosed` | - | - |
| `closedWriters` Set (bot) | `src/execution/closedRecords.ts` | `startClosedRecordWriter` | - | - |
| `allowlistRechecks`, `resumeArming` Maps, `resumeArmedChains` Set (bot) | `src/app/resumeAntiRug.ts` | `scheduleAllowlistRecheck`, `armResumedChain`, `resumeAntiRugMonitoring` | - | - |
| `rebaselineAlerted` Map (bot) | `src/app/resumeExit.ts` | `alertRebaselineOnce` | - | - |
| `shutdownDrains` Map (bot) | `src/app/shutdown.ts` | `registerShutdownDrain` | - | - |
| `liveExitStates` Map, `closedMonitors` WeakSet, `intentPositions` Map (exitEngine) | `src/exit/liveState.ts` | `markMonitorClosed`, `registerIntentPosition` | `teardownGenuineClose`, `beginPendingClose`, `rebindExitPosition`, `teardownIntentClose`, `stopMonitoringReorgedBuy` (positionMemory.ts); `startExitMonitor`, `resumeExitMonitor` (monitor.ts) | - |
| `sellTaxAssumedLogged` Set, `noFloorStreaks`, `probeNullStreaks` Maps (exitEngine) | `src/exit/sellFloor.ts` | all their writers | - | - |
| `positionDecimals`, `probeDecimals` Maps, `positionDecimalsAlerted` Set, `routinePausedPositions` Set, `nonClosingAlerted` Map (exitEngine) | `src/exit/positionMemory.ts` | all writers except one | `handleNonClosingExit` (nonClosing.ts) on `routinePausedPositions` and `nonClosingAlerted` | `_positionMemoryForTesting`, `_resetRoutinePauseForTesting` (both in positionMemory.ts) |
| `watchedExitAttempts` Set, `exitAttemptUnresolvedSince`, `exitAttemptScanCursor`, `exitAttemptAlerted` Maps (exitEngine) | `src/exit/attempts.ts` | all their writers | - | - |
| `exitWorker` (ExitWorker instance), `realSellExecutor`, `identityWatchdog` (exitEngine) | `src/exit/worker.ts` | `enqueueExit` and the seams | - | `_setSellExecutorForTesting`, `_setExitWatchdogForTesting`, `_resetExitWorkerForTesting` (worker.ts) |
| `chainState` Map (detector) | `src/anti-rug/chainState.ts` | `ensureChainState` | `_resetRegistryForTesting` (detector.ts) | `_resetRegistryForTesting` stays in detector.ts (the AC-47 file `wsReconnectBackfill.test.ts` reads it from there) |
| `pendingV3Burn`, `pendingGates` Maps, `rugEventStates` WeakMap (detector) | `src/anti-rug/eventState.ts` | `holdForGate`, `releaseGateHold`, `rugEventHandle` | `handleV3BurnArrival`, `handleV3CollectArrival` (signals/evaluate.ts); `_resetRegistryForTesting` (detector.ts) | `_clearPendingV3BurnForTesting`, `_getPendingV3BurnForTesting` (eventState.ts) |
| `rugEventTickers` Map (detector) | `src/anti-rug/rugEvents.ts` | `closeCompleteRugEvents`, `ensureRugEventTicker` | `_resetRegistryForTesting` | - |
| `checkpoints` Map (detector) | `src/anti-rug/checkpoints.ts` | `checkpointFor` | `_resetRegistryForTesting` | - |
| `v3NoLockSuppressionLogged` Set (detector) | `src/anti-rug/signals/rules.ts` | `noteV3NoLockSuppression` | `_resetRegistryForTesting` | - |
| `blockListenerAlerted` Set (detector) | `src/anti-rug/signals/confirmGate.ts` | `blockListenerFailed` | `_resetRegistryForTesting` | - |
| escape state (detector) | lives in `src/anti-rug/registry.ts` already (25-17) | - | - | `_getPendingEscapeForTesting` (escape.ts) reads the registry's map |
| `locks` Map, `held` AsyncLocalStorage (nonceAuthority) | `src/infra/concurrency/nonceAuthority.ts` (guarded) | `lockFor`, `dispatchFree`, `withNonceLock` | - | `_resetNonceChainsForTesting` (kept module) |
| `runTickets` WeakSet, `stuckWallets` Map (nonceAuthority) | `src/infra/concurrency/nonceLockQueue.ts` | `markWalletStuck`, `clearWalletStuck` | `createNonceLockTicket` (`runTickets.add`), `_resetNonceChainsForTesting` (`stuckWallets.clear`) in the kept module | - |
| `lentPayloads` WeakSet (txSettle) | `src/submission/settleTakeover.ts` | - | `settleUnderLock` (txSettle.ts) | - |
| `httpProviders`, `httpChainIds`, `wsOwners` Maps (provider) | `src/infra/providers/index.ts` | `getProvider`, `getWsOwner` | - | - |
| read-only tables (`CONFIRM_SUFFIXES`, `TAKEOVER_ELIGIBLE_OPS`, `PLAIN_EFFECTS`, `HALTS`, `TERMINATORS`, `CHAIN_TEMPLATES`, the allowlists, the spec arrays) | with their readers as section 2 lists | none | - | - |
| the db connection `db` and the 74 prepared statements (db) | `src/infra/db/connection.ts` (`db`); each table module (statements) | - | - | D-16 replaces `db` with `requireDb()` later |

## 4. Registration homes

The six `registerSingleton` names, where each one ends up, and the constraints the identity test sets:

| Name | Today | Registration home after the restructure | What the home keeps | First step |
|---|---|---|---|---|
| `nonceAuthority` | `src/utils/nonceAuthority.ts:68` | `src/infra/concurrency/nonceAuthority.ts` | the call, `locks`, `held` and every function that reads them; re-exports the types and queue helpers | whole-file MOVE, 27-05; split 27-08 |
| `exitManager` | `src/utils/exitManager.ts:18` | `src/infra/concurrency/exitManager.ts` | the whole file (no split) | whole-file MOVE, 27-05 |
| `exitEngine` | `src/exitEngine.ts:5536` | `src/exit/exitEngine.ts` | the call plus named re-exports of every old `exitEngine.ts` export (the exit surface) | whole-file MOVE, 27-10; R1; then splits |
| `antiRugDetector` | `src/anti-rug/detector.ts:228` | `src/anti-rug/detector.ts` (unchanged) | the call, `registerAntiRugPosition`, `startChainAntiRugListener`, `_resetRegistryForTesting`, the `bindAntiRugArm` call, and named re-exports (the detector surface) | no move; splits 27-11 |
| `chainStop` | `src/chainStop.ts:33` | `src/chain/chainStop.ts` | the whole file | whole-file MOVE, 27-06 |
| `antiRugRegistry` | `src/anti-rug/registry.ts:153` | `src/anti-rug/registry.ts` (unchanged) | the whole file | none |

**Constraints from `test/realpath/ordering/identity.test.ts` (an AC-47 file; it may change only in move commits):**

- C1, `:120`: `path.basename(firstIdentity)` must equal `nonceAuthority.ts`, `exitManager.ts`, `exitEngine.ts`, `detector.ts`, `registry.ts` or `chainStop.ts`. Every home above keeps its file name. A home named `index.ts` or `worker.ts` would fail, and the literal cannot change in a move commit, because a bare base name does not resolve to a file.
- C2, `:139-146`: the module the test loads by path must be the same module object as `sc.graph.exitEngine` / `sc.graph.detector` / `sc.graph.exitManager` / `sc.graph.registry`. So `test/realpath/harness/world.ts` keeps those four Graph members pointing at the registration homes, and the homes re-export every member other tests read through the Graph (section 5).
- C3, the `?realpath-second-copy` copies: a second evaluation of the home must do nothing before its `registerSingleton` throws. Each home's top level before the call is imports and re-exports only, and `bindAntiRugArm(...)` comes after the call, so a refused copy cannot rebind.
- Order: for every home that moves, the first commit is the pure move of the whole file to the home path (the identity test's plain and `?realpath-second-copy` specifiers change in that move commit only). Later splits only extract statements out of the home. So the identity test changes only in the five move commits (nonceAuthority, exitManager and `src/guards/epoch.ts` in 27-05, chainStop in 27-06, exitEngine in 27-10). It also names `src/guards/epoch.ts` (`graphEpoch()`), which moves to `src/infra/epoch.ts` in 27-05.

## 5. Barrels (surfaces) and test impact

### 5.1 Surfaces instead of domain barrels

ARCHITECTURE §3.2 proposed `exit/index.ts`, `anti-rug/index.ts` and `chain/index.ts` barrels "with the old surface" of one file each. The live tree adds two constraints: the identity test (C2) and per-module mocks (5.2). The rule this document applies:

**Every split file keeps exactly one surface: the path its importers and `vi.mock` calls use after its move. The surface re-exports exactly that file's old exports (named re-exports, never a blanket `export *` of a fragment, so names that became exported only for the split do not leak). Code outside the file's fragments imports the surface. A surface never re-exports another original file's members.**

| Original file | Surface | How it becomes the surface | `index.ts`? |
|---|---|---|---|
| `src/exitEngine.ts` | `src/exit/exitEngine.ts` | whole-file move (27-10); splits leave the registration plus re-exports | no `exit/index.ts` |
| `src/anti-rug/detector.ts` | `src/anti-rug/detector.ts` | stays; splits leave the registration, 3 functions, the bind call plus re-exports | no `anti-rug/index.ts` |
| `src/utils/db.ts` | `src/infra/db/index.ts` | whole-file move (27-05); ends as a pure barrel | yes |
| `src/chainRegistry.ts` | `src/chain/index.ts` | whole-file move (27-06); ends as a pure barrel | yes |
| `src/utils/provider.ts` | `src/infra/providers/index.ts` | whole-file move (27-05); keeps the HTTP/WS getters plus re-exports of `wsOwner.ts` | yes (with its own statements) |
| `src/preflight.ts` | `src/ops/preflight/index.ts` | risk parts extracted at the old path (27-08); whole-file move (27-11); ends as a pure barrel (re-exporting the risk members too) | yes |
| `src/utils/nonceAuthority.ts` | `src/infra/concurrency/nonceAuthority.ts` | kept module re-exports the type and queue fragments | no |
| `src/utils/txSettle.ts` | `src/submission/txSettle.ts` | kept module re-exports `settleTakeover.ts` | no |
| `src/utils/mevStrategies/reconciliation.ts` | `src/submission/mev/reconciliation.ts` | kept module re-exports its 4 fragments | no |
| `src/utils/envNumber.ts` | `src/config/envNumber.ts` | kept module re-exports its 5 fragments | no |
| `src/utils/dbSchema.ts` | `src/infra/db/dbSchema.ts` | kept module re-exports `legacyDataUpgrade.ts` | no |
| `src/config.ts` | `src/config/legacy.ts` | kept module re-exports `REQUIRED_ENV_VARS` if any importer uses it | no |
| `src/utils/mevStrategies/{flashbots,bloxroute}.ts`, `src/utils/honeypot/bytecodeScan.ts` | their moved paths | kept module re-exports its helper fragment's old exports | no |
| `src/bot.ts` | none (it dissolves into five domains) | its members become public modules of their domains; tests use the bot view (5.4) | no |

Two narrow exceptions to "import the surface", both declared in the matrix: risk imports `src/submission/mev/gasMath.ts` and `src/submission/mev/types.ts` directly (ARCHITECTURE §4.1), and the execution-side affordability gate imports `src/risk/affordability.ts` (the check's own module). `app/` keeps importing `preflight` and `checkWalletBalance` through `src/ops/preflight/index.ts` (app → ops is allowed), so the preflight mocks that stub `checkWalletBalance` keep intercepting it.

Domain-wide barrels add nothing here: no test mocks a whole domain. A domain barrel that gathered separately mocked modules (for example the anti-rug registry, LP baseline and circuit breaker with the detector) would break those tests' factories. It would also bring back cycles that a surface cannot create (`exit` → anti-rug barrel → detector → exitTrigger → exit).

### 5.2 `vi.mock` / `vi.doMock` factories of the split modules

A scratch TypeScript-AST scan of every test and script file counted the calls whose first argument resolves to one of these modules, read each factory's object keys, and set them against the surface rule above.

| Module | Calls (AST) | Factory keys seen | After the restructure |
|---|---:|---|---|
| `src/utils/db.ts` | 65 | per-test db members | Specifier changes in the 27-05 move commit only; bodies unchanged (the surface keeps every member). The plan's "66" was a text count; the AST finds 65 calls with a resolvable specifier, and the rest are template text in `scripts/check-realpath-mocks.ts` fixtures (helper-built paths) and comments. |
| `src/config.ts` | 25 | `{ CONFIG }` | Specifier changes in the 27-06 move; unchanged by the 27-07 split (`CONFIG` stays in `legacy.ts`). They change when `CONFIG` is removed (27-19, OD-63), which is that plan's own planned test change, not a placement effect. |
| `src/exitEngine.ts` | 22 | `{ reconcileExitAttempts, executeFullSell, exitGiveUpMs }`, `{ startExitMonitor, resumeExitMonitor, setExitWorkerWatchdog, ... }`, `{ ...actual, startExitMonitor }`, `{ exitConfig, queryPrice, privateAttemptBudget, ... }` | Specifier changes in the 27-10 move only; bodies unchanged. `anti-rug/exitTrigger.ts` and `anti-rug/dryRunOutcomes.ts` import the surface, so the exitTrigger tests' one mock still covers both (with a full-sell leaf import, `dryRunOutcomes` would load the real exit leaves where a mock stood before). |
| `src/riskManager.ts` | 17 | `{ canSnipe, recordSnipe, ... }` | move only; unchanged |
| `src/utils/provider.ts` | 15 | `{ getProvider, getWallet, getWsProvider }`, `{}` | move (27-05) only; those three stay in `index.ts` |
| `src/anti-rug/detector.ts` | 12 | `{ registerAntiRugPosition, startChainAntiRugListener[, stopAntiRugHttpPollers] }` | no change at all (the path never moves; the surface keeps or re-exports all three) |
| `src/preflight.ts` | 11 | `{ preflight, checkWalletBalance[, checkEntryExitAffordability] }`, `{ ...actual, preflight, preflightDryRun }` | Specifier changes in the 27-11 move. **6 bodies change** (F6, 9 (b)): botWiring, deliberateBuyArmMonitoring, exitFailedHeldResume, noDoubleBuyReconcile, snipeFailClean, inclusionReconciliation. The other 5 are unchanged: `{ preflight, checkWalletBalance }` stays on the ops surface app imports, and `...actual` gets the real check either way. |
| `src/utils/txSettle.ts` | 11 | `{ ...actual, settleUnderLock }` | move only; `settleUnderLock` stays in the surface |
| `src/utils/mevStrategies/reconciliation.ts` | 9 | `{ ...actual, reconcileInclusion }`, `{ reconcileInclusion, buildReconcileConfig }` | move only; exit and execution import the surface. No test mocks reconciliation without `...actual` while running the real affordability code. |
| `src/utils/nonceAuthority.ts` | 8 | `{ createNonceLockTicket, currentNonceLockScope, withNonceLock }`, `{ ...actual[, withNonceLock] }` | move only; all three stay in the kept module |
| `src/utils/honeypot/bytecodeScan.ts` | 8 | `{ isMutableTokenForChain }` | move only |
| `src/chainRegistry.ts` | 6 | `{ ...actual, buildChainRegistry, createChainContext, getEnabledChains }` | move (27-06) only |
| `src/utils/mevStrategies/flashbots.ts`, `bloxroute.ts` | 1 + 1 | `{ FlashbotsMevStrategy }`, `{ BloxrouteMevStrategy }` | move only; the classes stay |
| **Total** | **211** | | **6 factory bodies change (9 (b)); none other changes because of a move or split** |

### 5.3 `test/realpath/harness/world.ts` Graph members

| Member | Today | After | When it changes |
|---|---|---|---|
| `bot` | `import('src/bot.ts')`, `typeof import(...)` | `loadBotModules()` from the bot view helper (5.4); type `BotModules` | 27-12 test-harness commit (9 (b)), before the first bot.ts split |
| `exitEngine` | `src/exitEngine.ts` | `src/exit/exitEngine.ts` (the registration home and exit surface; C2) | 27-10 move commit |
| `detector` | `src/anti-rug/detector.ts` | unchanged (C2) | never |
| `registry` | `src/anti-rug/registry.ts` | unchanged | never |
| `chainRegistry` | `src/chainRegistry.ts` | `src/chain/index.ts` | 27-06 move commit |
| `dbModule` / `db` | `src/utils/db.ts` / `dbModule.db` | `src/infra/db/index.ts` / `requireDb()` later (D-16) | 27-05 move commit; D-16 harness commit |
| `exitManager` | `src/utils/exitManager.ts` | `src/infra/concurrency/exitManager.ts` | 27-05 move commit |
| `telegramListener` | `src/telegramListener.ts` | `src/detection/telegramListener.ts` | 27-11 move commit |

Member names stay the same, so the roughly 60 real-path tests that read `sc.graph.bot.X` / `sc.graph.exitEngine.X` / `sc.graph.detector.X` change nothing. `loadGraph`'s import order stays as it is (db, chain, exitManager, exit, detector, registry, then the bot view, then the Telegram listener).

### 5.4 The test-side view of the dissolved `bot.ts` (input to 9 (b))

32 test, fixture and harness files load `src/bot.ts` themselves (static import, `import()` or `typeof import()`). About 60 more reach it only through `world.ts`'s `Graph.bot`, and 5 more name it only inside strings (codemod manual checks: `scripts/red-proof-bot-wiring.ts`, `scripts/red-proof-conversions.ts`, `test/rails/probes/importProbe.ts`, `test/unit/guards/singleton.test.ts`, `test/unit/sourceTextGate.test.ts`). The 32, with the module each member they read lands in:

| File | Loads bot.ts by | Members read → target module | Modules |
|---|---|---|---:|
| `test/fork/captureRehearsal.fork.test.ts` | `import()` | handleNewPairForChain → execution/snipeV2 | 1 |
| `test/fork/deliberateBuyReplay.fork.test.ts` | `import()` | executeDeliberateBuy → execution/deliberateExecute | 1 |
| `test/fork/exitStatePersistence.fork.test.ts` | `import()` | handleNewPairForChain → execution/snipeV2 | 1 |
| `test/fork/realLaunchReplay.fork.test.ts` | `import()` | handleNewPairForChain, handleNewV3PoolForChain → snipeV2, snipeV3 | 2 |
| `test/integration/anti-rug/botWiring.test.ts` | `typeof import`, `import()` | startMultiChainBot, resumeAntiRugMonitoring, handleNewPairForChain, handleNewV3PoolForChain, executeDeliberateBuy → app/orchestrator, app/resumeAntiRug, snipeV2, snipeV3, deliberateExecute | 5 |
| `test/integration/killswitchCheckpoints.test.ts` | `import()` (`(bot as any).…`) | handleNewPairForChain, handleNewV3PoolForChain → snipeV2, snipeV3 | 2 |
| `test/integration/midRunWalletCheck.test.ts` | `import()` | startMultiChainBot → app/orchestrator | 1 |
| `test/integration/pauseFlow.test.ts` | `import()` | startMultiChainBot → app/orchestrator | 1 |
| `test/integration/preflightInvocation.test.ts` | `import()` | startMultiChainBot, handleNewPairForChain, handleNewV3PoolForChain, v3LiquidityGate → orchestrator, snipeV2, snipeV3, safety/liquidity | 4 |
| `test/integration/v2HoneypotIntegration.test.ts` | `import()` | handleNewPairForChain → snipeV2 | 1 |
| `test/integration/v3HoneypotIntegration.test.ts` | `import()` | handleNewV3PoolForChain → snipeV3 | 1 |
| `test/integration/v3LiquidityWait.test.ts` | `import()` | waitForLiquidity → safety/liquidity | 1 |
| `test/realpath/fixtures/buyKillChild.ts` | `import()` | handleNewPairForChain, handleNewV3PoolForChain, startMultiChainBot → snipeV2, snipeV3, orchestrator | 3 |
| `test/realpath/fixtures/exitKillChild.ts` | `import()` | resumeMultiChainMonitoring → app/resumeExit | 1 |
| `test/realpath/fixtures/globalRejectionChild.ts` | `import()` | startMultiChainBot, registerShutdownDrain → orchestrator, app/shutdown | 2 |
| `test/realpath/triage/fixtures/AUD-DB-015-bootChild.ts` | `import()` | startMultiChainBot → orchestrator | 1 |
| `test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts` | `import()` | resumeMultiChainMonitoring → resumeExit | 1 |
| `test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts` | `import()` | resumeMultiChainMonitoring → resumeExit | 1 |
| `test/realpath/triage/fixtures/bundleWaitCrash.ts` | `import()` for its side effect (loads the whole graph) | none read; needs the whole bot graph loaded | all |
| `test/realpath/triage/fixtures/hostHeaderCrash.ts` | `import()` for its side effect | none read; needs the whole bot graph loaded | all |
| `test/realpath/triage/fixtures/unhandledRejectionCrash.ts` | `import()` | startDexListener → detection/dexListener | 1 |
| `test/realpath/triage/fixtures/wsReconnectRefused.ts` | `import()` | startDexListener → dexListener | 1 |
| `test/realpath/triage/AUD-BUY-011.test.ts` | static `import type` | BuyHandlerOutcome (type) → execution/buyState; also `Graph.bot` | 1 + Graph |
| `test/realpath/harness/world.ts` | `typeof import`, `import()` | the whole `Graph.bot` surface (about 30 members over 13 modules) | 13 |
| `test/unit/bot/buyNonceLock.test.ts` | `typeof import`, `import()` | submitBuyTx → execution/submitBuy | 1 |
| `test/unit/bot/deliberateBuyAffordability.test.ts` | `import()` | executeDeliberateBuy → deliberateExecute | 1 |
| `test/unit/bot/deliberateBuyArmMonitoring.test.ts` | `import()` | executeDeliberateBuy → deliberateExecute | 1 |
| `test/unit/bot/exitFailedHeldResume.test.ts` | `import()` | resumeMultiChainMonitoring, resumeAntiRugMonitoring → resumeExit, resumeAntiRug | 2 |
| `test/unit/bot/noDoubleBuyReconcile.test.ts` | `import()` | executeDeliberateBuy → deliberateExecute | 1 |
| `test/unit/bot/snipeFailClean.test.ts` | `import()` (`(bot as any).…`) | handleNewPairForChain, handleNewV3PoolForChain → snipeV2, snipeV3 | 2 |
| `test/unit/bot/twoStageSigint.test.ts` | static import, `import()`, `typeof import` | createTwoStageShutdown (re-export) → infra/twoStageShutdown; startMultiChainBot → orchestrator | 2 |
| `test/unit/mevStrategies/inclusionReconciliation.test.ts` | `import()`, `typeof import` | handleNewPairForChain, handleNewV3PoolForChain, submitBuyTx → snipeV2, snipeV3, submitBuy | 3 |

18 files read members that all land in one module; 14 need more than one module or the whole graph. Importing one execution module also loads a smaller part of the graph than importing `bot.ts` did (no API server, Telegram listener, detection or app modules). So even a "specifier only" change alters what those tests load. That is why 9 (b) recommends routing all 32 through one helper.

No AC-47 file loads `bot.ts` directly: `boot.test.ts`, `sameBlock.test.ts` and `wsOwner.test.ts` read `sc.graph.bot.*` through `world.ts`.

### 5.5 The AC-47 invariant files (27-INVARIANT-BASELINE.json)

For each file: every `src/` module it names by path, the members it reads, and why those members stay reachable through every split. Each file changes only in move commits, plus D-14's init line where it re-imports. A split never re-targets it.

| AC-47 file | `src/` modules it names by path (static, `import()`, `vi.mock`/`vi.doMock`) | Members it reads | Why they stay reachable | Commits that may touch it |
|---|---|---|---|---|
| `test/realpath/ordering/boot.test.ts` (7 tests) | none (harness and fixtures only) | via `world.ts`: `bot.executeDeliberateBuy`, `bot.startMultiChainBot`, `db.open`, `exitManager.hasExitMonitorTimer`, `registry.getRegisteredPositions` | the bot view merges `execution/deliberateExecute` and `app/orchestrator`; `exitManager.ts` is not split; `registry.ts` stays; `Graph.db` is kept by `world.ts` (D-16 swaps its source, not its name) | none |
| `test/realpath/ordering/sameBlock.test.ts` (2) | none | via `world.ts`: `bot.startDexListener` | merged from `detection/dexListener` | none |
| `test/realpath/ordering/identity.test.ts` (7) | `src/utils/nonceAuthority.ts`, `src/utils/exitManager.ts`, `src/exitEngine.ts`, `src/anti-rug/detector.ts`, `src/anti-rug/registry.ts`, `src/chainStop.ts` (each also as `?realpath-second-copy`), `src/guards/epoch.ts` | `EPOCH`; module identity of the six (C1-C3); via `world.ts`: `exitManager.hasExitMonitorTimer`, `registry.getRegisteredPositions`, `db.open`, the identity of `exitManager`, `exitEngine`, `detector`, `registry` | section 4: each home keeps its file name and its `registerSingleton`, and `world.ts` points at the homes | the 5 move commits (27-05 ×3, 27-06, 27-10) |
| `test/realpath/wsOwner.test.ts` (10) | `src/chainRegistry.ts` (`import type { DexConfig }`), `src/utils/provider.ts` (`import type { ChainWsOwner }`) | `DexConfig`, `ChainWsOwner` types; via `world.ts`: `bot.dexWsSubscriberName`, `bot.startDexListener`, `detector.startChainAntiRugListener`, `registry.getRegisteredPositions` | `chain/index.ts` re-exports `DexConfig` (from `chain/types.ts`); `infra/providers/index.ts` re-exports `ChainWsOwner` (from `wsOwner.ts`). 27-26's REFACTOR must keep a type named `ChainWsOwner` exported from `infra/providers/index.ts`. `dexWsSubscriberName` is in `detection/dexAlert.ts`, merged by the bot view | 27-05 (provider move), 27-06 (chainRegistry move) |
| `test/realpath/triage/AUD-ANTIRUG-026.test.ts` (1) | none | via `world.ts`: `detector.startChainAntiRugListener` | stays in `detector.ts` | none |
| `test/realpath/triage/AUD-API-023.test.ts` (1) | `src/api/ws/handler.ts` | `handleUpgrade` | `api/ws/handler.ts` is KEEP and not split | none |
| `test/integration/anti-rug/wsReconnectBackfill.test.ts` (9) | `src/anti-rug/detector.ts` (10 `import()`), `src/utils/provider.ts` (`import()`); `vi.doMock` of `src/utils/logger.ts`, `src/utils/notifier.ts`, `src/api/ws/broadcaster.ts`, `src/anti-rug/exitTrigger.ts`, `src/anti-rug/lpBaseline.ts`, `src/utils/db.ts` | from the detector: `registerAntiRugPosition`, `startChainAntiRugListener`, `_resetRegistryForTesting`, `_setEvaluateRugSignalsForTesting`; from the provider: `getWsOwner`, `getWsProvider` | the first three stay in `detector.ts` and the fourth is re-exported there; `getWsOwner`/`getWsProvider` stay in `infra/providers/index.ts`. The six mocks keep intercepting because every detector fragment imports `./exitTrigger.ts`, `./lpBaseline.ts`, `infra/db/index.ts`, `infra/logger.ts`, `infra/notifier.ts` and `infra/broadcast.ts`, the same paths the moves give the mock specifiers | 27-05 (logger, notifier, broadcaster, db, provider moves); D-14's one init line in its own `test(` commit |

No baseline file is left that this placement cannot hold, so section 9 has no AC-47 item.

## 6. Dependency-direction matrix

### 6.1 The matrix (runtime edges; "(t)" = type-only imports only; a module name = only that module)

Starts from ARCHITECTURE.md §4.1; the cells that differ are marked with their difference number.

| From ↓ may import → | infra | config | chain | safety | risk | submission | exit | anti-rug | execution | detection | ops | api | app |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| infra | ✓ | ✓ (M1) | (t) | — | — | — | — | — | — | — | — | — | — |
| config | `infra/logger.ts` only, until 27-19 (M1) | ✓ | — | — | — | — | — | — | — | — | — | — | — |
| chain | ✓ (M3) | ✓ | ✓ | (t) | — | — | — | (t) | — | — | — | — | — |
| safety | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — | — | — |
| risk | ✓ | ✓ | ✓ | — | ✓ | `mev/gasMath.ts`, `mev/types.ts` | — | — | — | — | — | — | — |
| submission | ✓ | ✓ | ✓ | — | — | ✓ | — | — | — | — | — | — | — |
| exit | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | `registry.ts` only | — | — | — | — | — |
| anti-rug | ✓ | ✓ | ✓ | — | — | ✓ | `exit/exitEngine.ts` only, from `exitTrigger.ts` and `dryRunOutcomes.ts` only (M2) | ✓ | — | — | — | — | — |
| execution | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | `exit/exitEngine.ts` (M9) | public modules (M9) | ✓ | — | — | — | — |
| detection | ✓ | ✓ | ✓ | — | — | — | — | — | `snipeV2.ts`, `snipeV3.ts` only (M10) | ✓ | — | — | — |
| ops | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ | — | — |
| api | ✓ | ✓ | ✓ | `honeypot/sanitize.ts` only | ✓ | — | `exit/exitEngine.ts`, `exit/exitBudget.ts` (M11) | public modules (M9) | — | — | — | ✓ | — |
| app | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (never `app/main.ts`) |
| `scripts/` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | — | never `app/main.ts` (M8) |

"Public modules" of anti-rug are today's anti-rug files (`allowlist`, `circuitBreaker`, `detector`, `dryRunOutcomes`, `events`, `exitTrigger`, `health`, `lpBaseline`, `registry`, `types`), never a detector fragment (R-FRAGMENT).

### 6.2 Differences from ARCHITECTURE.md §4.1 (each needs the operator's approval at D-10)

| # | Difference | Evidence (live tree) | Reason |
|---|-----------|----------|--------|
| M1 | infra → config allowed (runtime). config imports nothing in `src/`, except a transitional `config → infra/logger.ts` edge that 27-19 removes. §4.1 had config → logger and infra → nothing. | `provider.ts` imports `CONFIG`; `notifier`, `boundedRequest`, `nonceAuthority` and `logRange` read env through `envNumber`; today `config.ts` logs its refusals through the logger | AC-26 makes config the only env reader, so infra needs config values. If config imported the logger permanently and the logger read `LOG_LEVEL` from config, that would be a cycle (Pitfall 9: config refusals cannot log through the logger at the end). |
| M2 | anti-rug → exit: only `exitTrigger.ts` and `dryRunOutcomes.ts`, only the exit surface `exit/exitEngine.ts`. §4.1 had "fullSell via exitTrigger only". | `exitTrigger.ts` imports `executeFullSell, exitGiveUpMs`; `dryRunOutcomes.ts:26` imports `liveExitState, probePricePerToken` | Leaf imports would split the exitTrigger tests' single exitEngine mock (5.2). The surface also always loads the monitor, so R1's binding is never missing. No cycle, because exit imports only `anti-rug/registry.ts`, and that module imports nothing that reaches exit. Supersedes the 27-10 Task 2 criterion "exitTrigger imports the full-sell module, not the barrel" (9 (f)). |
| M3 | chain holds runtime state and reads the db (`chainStop` with `registerSingleton` and db rows; `positionDex` reads the db) | importers: chainStop by api, detection, app; positionDex by exit, api, execution | detection and api both need chain-stop, and neither may import app or risk |
| M4 | Helper fence (D-03) as a pattern; 6.3 | - | new rule |
| M5 | R-SIGN is the D-23 signer set (6.3), not §4.1's "only 5 modules import txManager" | census: 15 locked tx-signing sites in 9 post-move modules | §4.1 predates the Phase 24 modules |
| M6 | R-ENV is `src/config/` only; §4.1 also allowed `chain/registry.ts` | AC-26; D-12 | SPEC tightening |
| M7 | R-PRIVATE-SNIPE against the public **buy** leg only (D-19); 6.3 | snipe → arm → exit → public-fallback sell is a legitimate static path | a literal "cannot reach public submission" fails on today's graph |
| M8 | `app/main.ts` importable by nobody; `scripts/` never import `app/main.ts` | §4.1 | unchanged from §4.1; listed for completeness |
| M9 (new) | "barrel" means the split file's surface (section 5): execution and api import the exit surface `exit/exitEngine.ts` and anti-rug's public modules. There is no `exit/index.ts` or `anti-rug/index.ts`. | identity.test.ts:120, :145 (F2); 5.2 (F3) | a domain barrel breaks the identity test and the per-module mocks |
| M10 (new) | detection → execution only through the two new-pair handler modules (`snipeV2.ts`, `snipeV3.ts`). §4.1 had "barrel". | `dexWsSubscriber` and `createHttpPoller` call `handleNewPairForChain`/`handleNewV3PoolForChain` and nothing else in execution | narrower than §4.1, and no execution barrel to maintain |
| M11 (new) | api → `exit/exitBudget.ts` as well as the exit surface | `api/emergencyJob.ts:31` imports `createExitBudget`, `dashboardSellBudgetMs` | exitBudget stays its own public module, so exitEngine mocks never hide it (`controls.test.ts` mocks the exit engine and runs `emergencyJob`) |
| M12 (new) | the exit engine's internal monitor re-arm goes through a late-bound binding (R1), the second such binding after `bindAntiRugArm` | F1 | the only way to split the exit engine without a cycle; see 9 (e) for the alternative (a declared cycle exception) |
| M13 (new) | infra receives five pieces from bot.ts (`botLog`, `escalate`, `shutdownState`, `providers/socketTypes`) plus `twoStageShutdown.ts`. Their only chain edge is the `ChainContext` type in `escalate`, so infra stays type-only towards chain. | 2.1, F7 | the shutdown reader and the error-escalation helpers are used by execution, detection and app; infra is the lowest layer all three may import |

### 6.3 The rules, in words

- **Type-only crossings** are allowed only where a cell says "(t)": infra → chain types, chain → safety types (`HoneypotCheckerConfig`) and chain → anti-rug types (`AllowlistEntry`, `AntiRugConfig`). dependency-cruiser runs with `tsPreCompilationDeps`, so type-only imports are edges, and the rule exempts only the marked ones.
- **Dynamic `import()` is an edge** like a static import (the existing `no-circular` rule already counts it).
- **No cycles**, type-only and dynamic edges included, at every commit (2.0 rule 2), not only at the end.
- **R-FRAGMENT:** a fragment listed in section 2 under an original file may be imported only by that file's surface and by that file's other fragments. The cross-domain extractions (risk/ from preflight; the bot.ts modules) are not fragments.
- **D-03 helper fence (pattern, M4):** a module named `<name>.steps.ts` or `<name>.steps.<part>.ts` (lower-case `<part>`, for a function whose helpers exceed one module, for example `fullSell.steps.private.ts`) may be imported only by `<name>.ts` in the same folder and by other `<name>.steps*.ts` modules of the same `<name>`, with no cycle among them. Every Wave 4 helper module of a money-path function falls under this rule without a new approval. The two-part form is new against D-03's example; see 9 (i).
- **R-SIGN (D-23):** transaction-signing calls (the census's tx-signing kinds) may appear only in these modules. The set is the post-move home of each of the 15 locked `src/` census rows:

| Census row | Today | Function | Post-move module |
|---|---|---|---|
| SIG-013 | `src/bot.ts:2214` | `deliberateBuyBody` (public leg, `signer.signTransaction`) | `src/execution/deliberateBuy.ts` (27-12); `src/execution/deliberateBuy.steps.publicLeg.ts` after its 27-32 break-up |
| SIG-022, SIG-024, SIG-027 | `src/exitEngine.ts:1546`, `:1563`, `:1668` | `executePublicFallbackSell` (2 approvals, 1 sign) | `src/exit/publicFallbackV2.ts` |
| SIG-032, SIG-034, SIG-037 | `src/exitEngine.ts:1832`, `:1849`, `:1937` | `executePublicFallbackSellV3` | `src/exit/publicFallbackV3.ts` |
| SIG-062 | `src/utils/mevStrategies/bloxroute.ts:341` | `signAndRelay` | `src/submission/mev/bloxroute.ts` |
| SIG-064, SIG-065, SIG-066 | `src/utils/mevStrategies/flashbots.ts:480`, `:550`, `:628` | `signAndSubmit` (`signBundle`, `sendBundle`, `rawSendBundle` call) | `src/submission/mev/flashbots.ts` |
| SIG-067 | `src/utils/mevStrategies/passthrough.ts:244` | `signAndSettle` | `src/submission/mev/passthrough.ts` |
| SIG-069 | `src/utils/privateApproval.ts:215` | `sendOneApproval` | `src/submission/privateApproval.ts` |
| SIG-070 | `src/utils/txManager.ts:132` | `sendTxWithRetry` | `src/submission/txManager.ts` |
| SIG-071 | `src/utils/txSettle.ts:537` | `sendReplacement` (in `settleUnderLock`) | `src/submission/txSettle.ts` |

  15 rows in 9 modules. When a Wave 4 break-up moves one of these calls into the function's fenced `.steps` sibling, that sibling joins the set for the same census row, which must still be `locked` (9 (i)). The message-signing site SIG-063 (`rawSendBundle`, `signMessage`) moves to `src/submission/mev/flashbotsBundle.ts`. It is not tx-signing and not in the set. The 2 unlocked rows in `scripts/recover-sell-ladys.ts` stay outside `src/` and in the census exceptions as today.
- **R-PRIVATE-SNIPE (D-19, M7):** the deliberate buy's public leg goes into its own module, `src/execution/deliberateBuy.steps.publicLeg.ts`, in `deliberateBuyBody`'s break-up (27-32). Today it is inline from about `bot.ts:2049` ("The public leg is a direct router.swap...") to the end of `deliberateBuyBody`, with SIG-013 at 2214. A `reachable` ban stops `src/execution/snipeV2.ts` and `src/execution/snipeV3.ts` from reaching that module; until 27-32 the ban targets `src/execution/deliberateBuy.ts`, which holds it. A direct-import ban stops the snipe code (`src/execution/snipe*.ts`, `src/execution/submitBuy.ts`) from importing `src/submission/mev/passthrough.ts`. The exit engine's public-fallback sell, reached through monitor arming, stays allowed. The analyzer confirms neither snipe module reaches `execution/deliberateBuy.ts` or the passthrough module directly in the proposed layout (they reach 16 and 18 modules inside bot.ts's split, none deliberate). `txManager.ts`'s own import of the passthrough strategy is the per-chain strategy choice, not a snipe import.
- **R-API-LEAF:** nothing outside `src/app/` imports `src/api/**`.
- **R-MAIN:** nothing imports `src/app/main.ts`; `scripts/` never do (M8). `scripts/deliberate-buy.ts` names it as a child-process path, which is not an import.
- **R-ENV (M6):** `process.env` appears only under `src/config/` (enforced by D-12's AST unit test, not by dependency-cruiser).

### 6.4 What the rules enforce, by tool

dependency-cruiser (27-14, severity error): the matrix cells, R-FRAGMENT, the D-03 fence, no cycles, R-API-LEAF, R-MAIN, R-PRIVATE-SNIPE (`reachable` plus direct import). The signing census (27-14): the R-SIGN file set. The D-12 AST unit tests: R-ENV and the timer bans. Each rule is shown failing once on a fixture (AC-45).

### 6.5 Check of the proposal against the live graph

All 1,135 post-restructure dependencies were tested against 6.1: the 224 import edges between modules that are not split (mapped through the placement), plus the 911 uses by the proposed fragments of names imported from other modules (each mapped to the module that holds the name). Only five edges were flagged, and all five are the type-only chain → safety/anti-rug imports the matrix allows (`chainRegistry.ts` imports them with `import type`; the scratch pass could not see that for fragments). No other edge breaks a cell. Observed counts per domain pair (edges and name uses together; the row imports the column; a dot means none):

```
            infr conf chai safe risk subm exit anti exec dete  ops  api  app
infra         41    9    2    .    .    .    .    .    .    .    .    .    .
config         2    3    .    .    .    .    .    .    .    .    .    .    .
chain         14    5    2    2    .    .    .    4    .    .    .    .    .
safety        10    1   10   14    .    .    .    .    .    .    .    .    .
risk           4    5    2    .    .    3    .    .    .    .    .    .    .
submission    37    5    3    .    .   85    .    .    .    .    .    .    .
exit         124    9   85    .    .   54    5    2    .    .    .    .    .
anti-rug      45    1   39    .    .    .    2   75    .    .    .    .    .
execution    100    3   36   18   21   25    8   14    2    .    .    .    .
detection     15    1   20    .    .    .    .    .    .    1    .    .    .
ops            7    2    .    .    .    1    .    .    .    .    .    .    .
api           25    1   17    1    3    .    6    2    .    .    .   18    .
app           29    6   20    .    .    2    5   13    .    3    2    1    2
```

(These counts leave out edges between fragments of the same original file; those were checked separately and are in section 2's group edges.)

## 7. Import-time exceptions (named for the operator's ruling)

AC-21 and D-08: importing any module except `src/app/main.ts` has no observable effect, and `registerSingleton` is the only import-time action. The named exceptions:

| # | Exception | Where (after the moves) | Effect | Basis |
|---|---|---|---|---|
| E1 | `registerSingleton(name, import.meta.filename, EPOCH)` | the six homes of section 4 | records the module's identity; throws on a duplicate | D-08 |
| E2 | the inert logger root and its module-level `logger.child()` calls (35 today) | `src/infra/logger.ts` and 35 modules | creates objects; writes nothing and registers no exit listener until `initLogger()` | D-15 |
| E3 | `bindAntiRugArm(registerAntiRugPosition)` | `src/anti-rug/detector.ts` (last statement) | stores a function reference; no I/O | D-21. The reason "partial setups such as `scripts/deliberate-buy.ts`" is out of date: that script is now a launcher (F11). The binding still matters for tests and harness code that load part of the graph. |
| E4 | `evaluateRugSignalsShim = evaluateRugSignals` | `src/anti-rug/dispatch.ts` (moves with the shim, its setter and `dispatchEvent`) | assigns a module-level binding; no observable effect | named here for the ruling (27-04 plan) |
| E5 | `bindExitMonitorArm({ resumeExitMonitor, startExitMonitor })` (only if 9 (e) approves R1) | `src/exit/monitor.ts` (last statement) | stores function references; no I/O | new; same shape as E3 |
| E6 | `const exitWorker = new ExitWorker()` | `src/exit/worker.ts` | field initializers only, no timer | allocation, like the module-level `new Map()` calls; listed so AC-21's test knows it |
| E7 | `src/app/nodeFloor.ts`'s Node-version check at import | `src/app/nodeFloor.ts`, imported only by `src/app/main.ts` | writes stderr and exits only on a Node below the floor (never under the pinned 26.15.0) | entry-only module (RESEARCH §4); its own test (mainEntry) covers it |

Not exceptions: these import-time actions are removed by later plans, and AC-21's test runs after them. They are the db opening and statement preparation (`initDb`, D-08/D-16), `exitConfig = buildExitConfig()` (D-16 stand-in), `riskConfig = loadRiskConfig()` (risk init), `validateEnvVars()` and the network check (`config/requiredEnv.ts`, `config/legacy.ts`; OD-63 work), `src/config/load.ts` and `src/config/loadLegacyLogOrder.ts` (deleted 27-19), `_sessionCleanupTimer` (`api/middleware/auth.ts`, init) and the `package.json` read in `api/routes/health.ts` (init).

## 8. Move order (leaves first, by plan)

Pure moves rewrite every reference, so their order is guidance (leaves first keeps each diff small). The **split** order is binding: inside each file, a fragment is extracted only after every fragment it imports (2.0 rule 2). The orders below come from the analyzer's fragment graph.

- **27-05 (infra moves).** `utils/logger.ts` first (the tracer, 140 references), then the leaves that import nothing in `src/`: `abis`, `amounts`, `withTimeout`, `repoRoot`, `redact`, `telegramMarkdown`, `processLock`, `guards/singleton`, `guards/epoch`, `twoStageShutdown`, `api/ws/broadcaster` → `infra/broadcast.ts`. Then `boundedRequest`, `logRange`, `notifier`, `dbSchema`, `dbPath`, `dbUpgrade`, `db` → `infra/db/index.ts`, `exitManager`, `nonceAuthority`, `provider` → `infra/providers/index.ts`.
- **27-06 (config, chain, safety, risk, submission, exit leaf).** config: `env/loadEnv`, `env/load`, `env/loadLegacyLogOrder`, `utils/envNumber`, `config.ts` → `config/legacy.ts`. chain: `nativeCurrency`, `positionRef`, `chainRegistry` → `chain/index.ts`, `chainStop`, `positionDex`. safety: `honeypot/{types,abi,sanitize,simulator,checkerContract,index,bytecodeScan}`, `safetyProviders/{lockShare,goplus,mudra,unicrypt}`, `tokenSafety`. risk: `riskManager`. submission: `exitAbort`, `minOut`, `walletNonceScan`, `receiptDecoder`, `mevStrategies/types`, `mevStrategies/reconciliation`, `mevStrategies/flashbots`, `txSettle`, `mevStrategies/bloxroute`, `mevStrategies/passthrough`, `txManager`, `privateApproval`. exit: `exitBudget`.
- **27-07 (splits).** db: `connection` > `trades` > `pnl` > `antiRug` > `controlState` > `exitState` > `exitAttempts` > `buyIntents` (`index.ts` ends as the barrel). dbSchema: `legacyDataUpgrade`. envNumber: `envSpecs` > `envRules` > `chainEnvSpecs` > `envParse` > `crossKeyRules`. config: `requiredEnv`. chainRegistry: `types` > `allowlists` > `templates` > `context` > `registry`.
- **27-08 (splits).** nonceAuthority: `nonceLockTypes` > `nonceLockQueue`. txSettle: `settleTakeover`. reconciliation: `reconcileConfig` > `gasMath` > `bids` > `inclusion`. bloxroute: `bloxrouteCancel`. flashbots: `flashbotsBundle`. bytecodeScan: `proxyProof`. provider: `wsOwner`. preflight (at `src/preflight.ts`): `risk/checkResult` > `risk/walletFloor` > `risk/affordability`.
- **27-10 (exit).** Move `exitEngine.ts` → `exit/exitEngine.ts`; REFACTOR R1; then `log` > `sellPolicy` > `config` > `pricing` > `attemptRecorder` > `strategyMath` > `sellTx` > `liveState` > `reorg` > `sellFloor` > `positionMemory` > `publicFallbackV2` > `publicFallbackV3` > `nonClosing` > `attemptRecord` > `attempts` > `fullSell` > `partialSell` > `worker` > `pollStrategy` > `monitor` (with `monitorArm` from R1). The home keeps only the registration and the re-exports.
- **27-11 (anti-rug, ops, detection).** detector: `detectorLog` > `chainState` > `eventState` > `escape` > `checkpoints` > `signals/rules` > `signals/confirmGate` > `signals/evaluate` > `rugEvents` > `dispatch` > `subscription` > `httpPoll` > `backfill` > `lifecycle`. preflight: move to `ops/preflight/index.ts`, then `common` > `checks/rpc` > `checks/mev` > `checks/checker` > `checks/antiRugGate` > `checks/crossEnv` > `checks/staleData` > `runner`. Moves: `alphaDrop`, `telegramListener` → `detection/`, `newTokenAlert` → `execution/`.
- **27-12 (bot.ts, lower layers).** The bot-view test-harness commit (9 (b)); REFACTOR R2; then `infra/botLog` > `infra/escalate` > `infra/shutdownState` > `infra/providers/socketTypes` > `execution/affordabilityGate` (after the 6-file preflight mock commit, 9 (b)) > `execution/buyRecord` > `detection/dexAlert` > `safety/liquidity` > `execution/buyState` > `execution/armPosition` > `execution/deliberateGuards` > `execution/submitBuy` > `execution/buyFinality` > `execution/deliberateRecord` > `execution/intentCommon` > `execution/deliberateBuy` > `execution/closedRecords` > `execution/intentArm` > `execution/intents` > `execution/deliberateExecute` > `execution/snipeOutcome` > `execution/deliberateConfirm` > `execution/snipeV2` > `execution/snipeV3` > `detection/httpPolling` > `detection/dexListener`.
- **27-13 (entry and app).** `main.ts` → `app/main.ts`, `guards/nodeFloor.ts` → `app/`, `utils/exitWatchdog.ts` → `app/`; DEL `guards/directEntry.ts` (D-20); the start-command text commit (9 (a)); then `app/shutdown` > `app/resumeExit` > `app/resumeAntiRug` > `app/boot` > `app/orchestrator`. The last commit empties and deletes `bot.ts`.

## 9. Items needing a sub-ruling

Each item: the question, the options, and the recommendation (listed first).

**Ruled 2026-12-16 (27-CONTEXT.md D-28 to D-36):** the operator chose the recommended answer to (a), (b), (c), (e), (f), (g), (h) and (i), so E5 in section 7 applies. For (d) the operator answered that nothing outside the repository starts the bot (D-31). The stale `dist/` folder was not put to the operator as its own question (D-31).

**(a) The start-command text.** Three BOT STOPPED alerts (`bot.ts:4574` → `app/orchestrator.ts`, `:6925` and `:6961` → `app/shutdown.ts`) and the deliberate-buy usage line (`main.ts:65`) name `src/main.ts`, and so does the usage text in `scripts/deliberate-buy.ts`. The direct-start refusals (`bot.ts:7010`, `guards/directEntry.ts:20`) are deleted with D-20. AC-20 says everything that names a file to run must name `src/app/main.ts`. The SPEC Constraints allow `behavior:` commits only for OD-63, OD-80 and AUD-API-012 (plus D-13 findings). Four test files assert today's text (F12).
- Recommended: one commit in 27-13 that changes only that text, plus the expected strings in those four test files, cited to OD-79 (decided: "name the D-07 start command"), with a dated SPEC note that AC-20's text change is allowed under OD-79. No recording holds the text.
- Alternative: leave the alert text naming `src/main.ts` (AC-20 is then not met for the alerts).

**(b) The test-side view of the dissolved bot.ts, and the 6 preflight factories.**
- Recommended: one `test(27-12):` harness commit before the first bot.ts split adds `test/helpers/botModules.ts`. It exports `loadBotModules()` (dynamic-imports every module in its `// restructure-composition-list` array and returns one object with a getter per member, so live bindings stay live) and the type `BotModules` (the `typeof import(...)` intersection the 27-03 judge reads). That commit points `world.ts`'s `Graph.bot` and all 32 files of 5.4 at it. The list starts as `[src/bot.ts]`; each split commit only adds the modules it creates (the judge's composition-list rule). No assertion or expected value changes. Static type imports (`AUD-BUY-011`'s `BuyHandlerOutcome`; `twoStageSigint`'s `createTwoStageShutdown`) re-target in the split commit that moves the member. No AC-47 file is repointed. Second, one `test(27-12):` commit, before the `execution/affordabilityGate.ts` split, adds a `vi.mock`/`vi.doMock` of `src/risk/affordability.ts` with the same `checkEntryExitAffordability` stub to the 6 files of F6 (keeping their preflight mock as it is). No assertion changes.
- Alternative 1: re-target the 18 single-module files to their module directly, and use the helper only for the 14 others (fewer helper users, but those 18 tests then load a smaller graph than today).
- Alternative 2: keep `enforceEntryExitAffordability` and `checkEntryExitAffordability` together in `risk/` (then risk needs the safety `sanitizeReason` edge, and the 6 tests can no longer stub the check separately from the gate; they would need a larger rewrite).

**(c) Placements left to judgment.**
- RESEARCH A3: `positionRef`, `positionDex`, `chainStop` in chain; `minOut`, `exitAbort`, `walletNonceScan` in submission. Recommended: as proposed. The importers in section 1 confirm each is the lowest domain its importers may reach.
- New against RESEARCH: `newTokenAlert.ts` in execution (F4); `twoStageShutdown.ts` in infra (F7); `enforceEntryExitAffordability` in `execution/affordabilityGate.ts` (F5; 27-12 Task 2 calls it "the affordability gate to risk"); `exitBudget.ts` as its own public exit module (M11); `MintSocketProvider` in `infra/providers/socketTypes.ts`; and the module names in section 2. Recommended: approve as written.

**(d) Outside the repository (RESEARCH Runtime State Inventory).** Does any desktop shortcut, `.bat` file, Task Scheduler entry or saved terminal command start `src/main.ts`? And confirm nothing runs the stale `dist/` folder (it is git-ignored and still holds an old CommonJS build: `dist/alphaDrop.js`, `dist/anti-rug/`, `dist/api/`, ...). The answer is recorded so 27-13 can list what the operator updates after the entry moves to `src/app/main.ts`.

**(e) The exit-engine cycle (F1).** The exit engine cannot be split into modules under 400 lines without an import cycle. This was not known when RESEARCH and 27-10 were written.
- Recommended: REFACTOR R1, the late-bound monitor re-arm (section 3), in its own commit in 27-10 before the splits. It follows the `bindAntiRugArm` precedent (25-17, D-21): it fails loudly if unbound, it is always bound in production because every importer of the exit surface loads the monitor, and it adds the named import-time exception E5. Behavior is unchanged when bound; the exit tests named in 27-10 and the re-arm pins judge the commit.
- Alternative: allow one declared cycle inside `src/exit/` (monitor ↔ sell modules) as an approved exception to "no cycles". That breaks SPEC "no cycles" and needs a SPEC amendment; NAC-4 forbids unapproved path exceptions.
- Alternative: keep the monitor, the worker and both sells in one module over 400 lines (breaks OD-12 "every file under 400, no exemptions").

**(f) Surfaces instead of new barrels (F2, F3, M2, M9).** 27-10 Task 1/2 says "add `src/exit/index.ts` as a pure barrel, re-target every importer and mock to it, `world.ts` to the barrel" and "exitTrigger imports the full-sell module, not the barrel". 27-11 lists `src/anti-rug/index.ts` and "Graph.detector is the anti-rug barrel". Done as written, the identity test (AC-47) fails at line 145, and the exitTrigger tests' mock no longer covers `dryRunOutcomes`.
- Recommended: section 5's rule. The exit surface is the registration home `src/exit/exitEngine.ts` (registration plus re-exports; the worker moves to `src/exit/worker.ts`). The detector surface is `src/anti-rug/detector.ts`. There is no `exit/index.ts` or `anti-rug/index.ts`. anti-rug imports exit only through the exit surface, from `exitTrigger.ts` and `dryRunOutcomes.ts` only. 27-10 and 27-11 follow this document where their wording differs. As a side effect, the 22 exitEngine and 12 detector mocks need no re-target at all beyond the one move commit.
- Alternative: add the barrels anyway and edit `identity.test.ts` outside a move commit (D-14's AC-47 rule makes that a stop, so this needs its own ruling).

**(g) State leaving a guarded module (F8).** `registerSingleton` refuses a second copy of the home file. Under this placement the detector's `chainState` map moves to `src/anti-rug/chainState.ts` and the exit worker to `src/exit/worker.ts`, one module below their guarded home. A duplicate load that goes through the home (the case the guard was built for: the same graph loaded under a second path) is still refused, because the home is evaluated as part of every such load. A direct second import of the state module alone would not be refused. `nonceAuthority`'s lock map stays guarded.
- Recommended: accept as described (no new guard names; the identity test's six names unchanged).
- Alternative: add `registerSingleton` calls for the new state modules (`antiRugChainState`, `exitWorker`) in a later REFACTOR. That adds two guarded names and two import-time actions that the identity test does not cover.

**(h) Collections mutated from sibling fragments (section 3).** For example `liveExitStates` is owned by `exit/liveState.ts` but `.set`/`.delete` are also called in `positionMemory.ts` and `monitor.ts`. This compiles and behaves as today.
- Recommended: keep it (verbatim splits; the mutators are listed in section 3 for review).
- Alternative: first add accessor functions in the owner and route every foreign mutation through them, in REFACTOR commits (about 15 collections, several inside money-path functions: more code changes on the sell path before the pins of 27-24).

**(i) The fence and signer-set patterns.**
- Recommended: approve the D-03 fence in the two-part form (`<name>.steps.ts` and `<name>.steps.<part>.ts`; needed because `fullSellLocked` (722) and `settleUnderLock` (619) produce more than 400 lines of helpers). Also approve that a signing call moved by a Wave 4 break-up into its function's fenced `.steps` sibling keeps its place in the R-SIGN set under the same census row, and must still be `locked`.
- Alternative: one `.steps.ts` per function (then the biggest break-ups need a new approval when their helpers pass 400 lines), and every moved signing site comes back to the operator.

