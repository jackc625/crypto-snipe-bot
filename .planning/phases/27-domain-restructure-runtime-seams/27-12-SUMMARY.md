---
phase: 27-domain-restructure-runtime-seams
plan: 12
subsystem: restructure
tags: [restructure, bot-ts, execution, detection, safety, infra, vitest, knip, d-29, r2]

requires:
  - phase: 27-11
    provides: the anti-rug detector, preflight and detection inputs dissolved; alphaDrop/telegramListener in detection/, newTokenAlert in execution/
  - phase: 27-08
    provides: risk/affordability.ts (the check the execution-side gate now imports directly)
provides:
  - test/helpers/botModules.ts loadBotModules(), the bot view with its 27-module composition list (D-29)
  - R2 shutdown-machine accessor; src/infra/shutdownState.ts
  - 26 modules split verbatim out of src/bot.ts into infra/, safety/, execution/ and detection/
  - bot.ts reduced to the app pieces 27-13 dissolves (orchestrator, boot, resume, shutdown)
affects: [27-13, 27-14, 27-W2-gate, 27-32]

actuals:
  tokens: 190598
  tasks: 3
  commits: 33
plan_head_before: c200564582ab33cf65f7659a99b5d0ea0d5115f1
plan_head_after: 4bdd396cac29cab52f7f0c9745ce6ccfdd4ffd54

tech-stack:
  added: []
  patterns:
    - "Bot view: tests read bot.ts's members through loadBotModules(); each split only extends its composition list"
    - "A split that removes the last named use of an import with import-time effects keeps it as a bare import at the same position, so the import-time order stays the same"
    - "An export used only by tests through the bot view gets a JSDoc @public tag for knip"

key-files:
  created:
    - test/helpers/botModules.ts
    - src/infra/botLog.ts
    - src/infra/escalate.ts
    - src/infra/shutdownState.ts
    - src/infra/providers/socketTypes.ts
    - src/safety/liquidity.ts
    - src/execution/affordabilityGate.ts
    - src/execution/buyRecord.ts
    - src/execution/buyState.ts
    - src/execution/armPosition.ts
    - src/execution/deliberateGuards.ts
    - src/execution/submitBuy.ts
    - src/execution/buyFinality.ts
    - src/execution/deliberateRecord.ts
    - src/execution/intentCommon.ts
    - src/execution/deliberateBuy.ts
    - src/execution/closedRecords.ts
    - src/execution/intentArm.ts
    - src/execution/intents.ts
    - src/execution/deliberateExecute.ts
    - src/execution/snipeOutcome.ts
    - src/execution/deliberateConfirm.ts
    - src/execution/snipeV2.ts
    - src/execution/snipeV3.ts
    - src/detection/dexAlert.ts
    - src/detection/httpPolling.ts
    - src/detection/dexListener.ts
  modified:
    - src/bot.ts
    - test/realpath/harness/world.ts
    - the 31 other test, fixture and harness files of 27-PLACEMENT.md 5.4
    - the six D-29 affordability-mock tests
    - test/realpath/triage/AUD-BUY-011.test.ts
    - scripts/red-proof-conversions.ts

key-decisions:
  - "Bot view type: a one-member intersection `& typeof import(...)` under `// prettier-ignore`, so the judge sees an intersection type from the first commit (prettier would collapse a one-member intersection and the first split would then fail the composition-type rule)"
  - "The bot view refuses a member name exported by two listed modules instead of picking one silently"
  - "Section 8 order (binding) used, not the plan's task order: harness, R2, infra pieces, the D-29 mock commit, affordabilityGate, then the rest; the liquidity gates (Task 1's tracer) were the 8th split"
  - "enforceEntryExitAffordability went to src/execution/affordabilityGate.ts (27-PLACEMENT.md F5, D-30), not src/risk/affordability.ts as the plan text says; the gate and deliberateBuyBody import checkEntryExitAffordability from src/risk/affordability.ts (execution -> ops is forbidden)"
  - "Import-time order preserved: when the V3 split removed bot.ts's last use of CONFIG, its config/legacy.ts import stayed as a bare import so env validation still runs before the database opens"
  - "knip: the four deliberateConfirm exports read only through the bot view carry JSDoc @public, narrower than making the module a knip entry"

patterns-established:
  - "Bot view composition list: every bot.ts split adds its new module to BOT_MODULES and BotModules, nothing else in test files"
  - "Static import-order check: compare the evaluation order of modules with import-time actions against the phase base before committing a split that drops an import"

requirements-completed: [STRUCT-01, STRUCT-02, STRUCT-03]

coverage:
  - id: D1
    description: "test/helpers/botModules.ts loadBotModules() (D-29); world.ts Graph.bot and the 31 other loaders use it; no assertion changed, no invariant file touched"
    requirement: STRUCT-03
    verification:
      - kind: unit
        ref: "test/unit/bot + 8 integration loaders + inclusionReconciliation (19 files, 117 tests) at 9e9797e"
        status: pass
      - kind: integration
        ref: "test/realpath/ordering + 12 fixture-spawning real-path tests (15 files, 84 tests) at 9e9797e"
        status: pass
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 9e9797e (invariant-file rule)"
        status: pass
    human_judgment: false
  - id: D2
    description: "R2 accessor, then 26 verbatim splits of bot.ts into infra/safety/execution/detection per 27-PLACEMENT.md section 2.1, in section 8 order"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-12 (33 commits, 0 failed)"
        status: pass
      - kind: other
        ref: "npm run typecheck / check:vi-mock / check:cycles at every commit"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every signing site keeps its lock; bot.ts's site (SIG-013) is now in src/execution/deliberateBuy.ts, locked; census 17 sites, 15 locked, unlocked list unchanged after every split"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "npm run check:census and the per-file census diff at every split"
        status: pass
    human_judgment: false
  - id: D4
    description: "No snipe module imports src/submission/mev/passthrough or the deliberate-buy module (R-PRIVATE-SNIPE, D-19)"
    verification:
      - kind: other
        ref: "! git grep -nE \"from '[^']*mev/passthrough(\\.ts)?'\" -- 'src/execution/*snipe*' and the scratch matrix check"
        status: pass
    human_judgment: false
  - id: D5
    description: "The buy side, the liquidity gates and the event wiring behave as before (per-commit pins: unit/bot, botWiring, inclusionReconciliation, pauseFlow, v2/v3 honeypot, v3LiquidityWait, telegramListener, chainRestart, wsReconnect, realpath ordering, wsOwner)"
    verification:
      - kind: integration
        ref: "test/realpath/ordering (boot, sameBlock, identity) and test/realpath/wsOwner at each split"
        status: pass
    human_judgment: true
    rationale: "The whole real-path, AUD triage and fork families run only at the W2 gate (D-02); this plan ran the named per-commit pins only"

duration: 54min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 12: The buy side and event wiring out of bot.ts Summary

**bot.ts (4,697 code lines) is now 992 code lines of app code. 26 verbatim splits moved the rest into 4 infra, 1 safety, 18 execution and 3 detection modules. Tests read bot.ts's members through the new `loadBotModules()` bot view. The deliberate buy's signing site is in `src/execution/deliberateBuy.ts`, still locked, and all 33 commits pass the restructure judge.**

## Performance

- **Duration:** 54 min
- **Started:** 2026-12-17T03:49:59Z
- **Completed:** 2026-12-17T04:44:08Z
- **Tasks:** 3 (all complete)
- **Files modified:** 61 (27 created, 34 modified)

## Accomplishments

- **The bot view for tests (D-29):** `test/helpers/botModules.ts` exports `loadBotModules()`. It imports each module in its `// restructure-composition-list` array, in order, and returns one object with a getter per member, so tests still see live bindings. A member name exported by two listed modules is refused. `BotModules` is the matching `typeof import` intersection. world.ts's `Graph.bot` and the 31 other files that loaded bot.ts use it. The list starts with `src/bot.ts`, so the module graph still loads in the same order. It ends with 27 modules.
- **R2 (27-PLACEMENT.md section 3):** `shutdownMachine` and its setter sit next to `bootShutdown`. `isShuttingDown` and `beginControlledShutdown` read it, and the four statements then moved to `src/infra/shutdownState.ts`.
- **26 verbatim splits** in the section 8 order. bot.ts keeps only the 27-13 app pieces: orchestrator, boot, resumeExit, resumeAntiRug, shutdown and the `import.meta.main` refusal (40 statements).
- **D-29 mock commit:** the six named tests stub `checkEntryExitAffordability` in `src/risk/affordability.ts` as well as in the preflight surface.
- **Signing census:** 17 sites, 15 locked, floor 17 and the same unlocked list after every split. The former bot.ts site (`deliberateBuyBody`, `signer.signTransaction` inside the `withNonceLock` arrow) is now `tx-signing locked src/execution/deliberateBuy.ts`.
- **R-PRIVATE-SNIPE:** snipeV2, snipeV3 and submitBuy import neither the passthrough strategy nor the deliberate-buy module.
- **Red-proof manifest:** each split that moved a row's find text got its row repointed in a separate `chore` commit (3 commits, 5 rows). `--check-manifest` ends at the same 17 failing rows that were already failing (Phase 29 HYG-03).

## Task Commits

The judge rule and result for each commit are shown. The census line after each split was the same: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17 ... 0 problem(s)`, with the site list equal to the base. From `9810d7b` on, the bot.ts site is in `execution/deliberateBuy.ts`, still locked.

**Task 1 (tracer): the bot view, then the liquidity gates**
1. `9e9797e` test: the bot view, loadBotModules(). Judge PASS (none)
2. `1452d26` refactor: R2, the shutdown-machine accessor. PASS (none)
3. `22ad551` split: botLog. PASS split
4. `f499990` split: escalate. PASS split
5. `8082313` split: shutdownState. PASS split
6. `be7c7a2` split: socketTypes. PASS split
7. `2ab3424` test: the six affordability mocks (D-29). PASS (none)
8. `595c574` split: affordabilityGate. PASS split
9. `3e4d6bd` split: buyRecord. PASS split
10. `20c24a5` split: dexAlert. PASS split
11. `1ea90ae` split: liquidity (the Task 1 tracer split). PASS split. The tracer gate (`--plan 27-12`, 11 commits) passed, so expansion went ahead.

**Task 2: buy pipelines, intent reconciliation, affordability gate**
12. `71f9304` split: buyState (AUD-BUY-011's type import re-targets). PASS split
13. `ffc865f` split: armPosition. PASS split
14. `b52297a` chore: repoint v2-arm-order and v2-exit-monitor-last. PASS (none)
15. `9a5bde0` split: deliberateGuards. PASS split
16. `97b1653` split: submitBuy. PASS split
17. `072d95f` split: buyFinality. PASS split
18. `98ef1f3` split: deliberateRecord. PASS split
19. `1ceba20` split: intentCommon. PASS split
20. `9810d7b` split: deliberateBuy (the signing site moves, still locked). PASS split
21. `d4d8351` split: closedRecords. PASS split
22. `6f0a49f` split: intentArm. PASS split
23. `30f5f8c` split: intents. PASS split
24. `e304937` split: deliberateExecute. PASS split
25. `067b754` split: snipeOutcome. PASS split
26. `b8d9542` split: deliberateConfirm. PASS split
27. `3e4d9f2` split: snipeV2. PASS split. The first try (`c041401`) got a FAIL and was soft-reset; see Deviations.
28. `202aabf` chore: repoint v2-row-placeholder-hash. PASS (none)
29. `b242daa` split: snipeV3. PASS split
30. `65103c1` chore: repoint v3-arm-order and v3-row-placeholder-hash. PASS (none)

**Task 3: DEX listener and HTTP poller**
31. `73e3d6f` split: httpPolling. PASS split
32. `e47be7e` split: dexListener. PASS split

**Close-out**
33. `4bdd396` chore: knip `@public` on the four deliberate-confirm exports read through the view. PASS (none)

`node scripts/check-restructure-commit.ts --plan 27-12`: 33 commits judged, 0 failed.

## New module sizes (code lines, `node scripts/check-sizes.ts --print`)

| Module | Code lines | Module | Code lines |
|---|---:|---|---:|
| src/execution/deliberateBuy.ts | 461 (over 400, 2.17; break-up 27-32) | src/execution/snipeOutcome.ts | 120 |
| src/execution/snipeV3.ts | 328 | src/execution/closedRecords.ts | 118 |
| src/execution/intentArm.ts | 303 | src/execution/deliberateExecute.ts | 109 |
| src/execution/deliberateConfirm.ts | 294 | src/execution/armPosition.ts | 90 |
| src/execution/snipeV2.ts | 289 | src/execution/deliberateRecord.ts | 84 |
| src/execution/intents.ts | 246 | src/execution/buyRecord.ts | 79 |
| src/detection/dexListener.ts | 227 | src/execution/affordabilityGate.ts | 35 |
| src/detection/httpPolling.ts | 209 | src/infra/escalate.ts | 29 |
| src/execution/buyState.ts | 177 | src/infra/shutdownState.ts | 12 |
| src/execution/submitBuy.ts | 161 | src/detection/dexAlert.ts | 10 |
| src/execution/buyFinality.ts | 152 | src/infra/providers/socketTypes.ts | 5 |
| src/safety/liquidity.ts | 135 | src/infra/botLog.ts | 2 |
| src/execution/deliberateGuards.ts | 133 | src/bot.ts (what is left) | 992 |
| src/execution/intentCommon.ts | 126 | | |

Every execution module except deliberateBuy.ts is under 400 code lines (Task 2 criterion). The modules holding snipeNewPair, snipeNewV3Pool and decideIntent are also under 400.

## Decisions Made

See `key-decisions` in the frontmatter. In short:
- The section 8 order and 27-PLACEMENT.md placement override the plan text: the gate went to `execution/affordabilityGate.ts`, and the liquidity gates were the 8th split.
- The bot view's type is a one-member intersection kept by `// prettier-ignore`.
- Import-time order is kept with a bare `config/legacy.ts` import.
- knip gets `@public` tags.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug, scratch tool] First snipeV2 commit refused by the judge (duplicated import comments)**
- **Found during:** Task 2 (snipeV2 split).
- **Issue:** The scratch split tool copied the full tokenSafety import, with its comments inside the braces, into snipeV2.ts. bot.ts kept the same comments because the V3 handler still needed that import. The judge found each comment once more after the commit (NAC-3).
- **Fix:** `git reset --soft HEAD~1` (the plan's rule). snipeV2.ts now has the bindings without the comments, and the tool emits bindings-only imports for any module that does not own the comments. Re-committed as `3e4d9f2`, judge PASS.
- **Files modified:** src/execution/snipeV2.ts. **Verification:** judge PASS, typecheck.

**2. [Rule 2 - Correctness] Import-time evaluation order kept in the V3 split**
- **Found during:** Task 2 (snipeV3 split).
- **Issue:** After the V3 split, bot.ts no longer named CONFIG. Dropping its import would have made `config/legacy.ts`'s import-time `validateEnvVars()` and NETWORK check run after `infra/db/connection.ts` opens the database. A refused start would then open the database before refusing. That is an observable change on the refusal path.
- **Fix:** bot.ts keeps `import './config/legacy.ts';` at the same position. A scratch static evaluation-order comparison against the phase base (`c2005645`) then shows the same relative order for every module with an import-time action. Those modules are the db connection and statements, the six `registerSingleton` homes, config, exit config, risk config, the API timer and package read, the detector and exit binds, and the Telegram LRUs. The only inversions are side-effect-free package loads: express, ws, cookie-parser, helmet and cors now load before `risk/riskManager.ts`. The same check was clean (SAME) for every commit before V3, and httpPolling and dexListener showed only those package inversions.
- **Committed in:** `b242daa`.

**3. [Rule 3 - Blocking] checkEntryExitAffordability imported from risk/affordability.ts**
- **Found during:** Task 2 (affordabilityGate and deliberateBuy splits).
- **Issue:** Kept verbatim, the moved import would have pointed at `ops/preflight/index.ts`, and execution → ops is forbidden (27-PLACEMENT.md 6.1).
- **Fix:** Both modules import the check from its own module, `src/risk/affordability.ts`. It is the same function object, and 27-PLACEMENT.md F5/F6 and 5.1 name this case. The D-29 mock commit came first, so the six tests stub it there.
- **Committed in:** `595c574`, `9810d7b`.

**4. [Rule 3 - Blocking] knip: four exports read only through the bot view**
- **Issue:** `checkDeliberateBuyGuards`, `releaseDeliberateHold`, `confirmDeliberateBuy` and `DeliberateBuyGuardVerdict` are used outside their module only by `deliberateHeld.test.ts`, through `sc.graph.bot`. knip does not resolve the view's variable `import()`, so it reported them as unused.
- **Fix:** Each has a JSDoc `@public` tag with the reason. This is knip's documented per-export exception, and it hides less than making the whole module a knip entry. Comments only.
- **Committed in:** `4bdd396`.

**5. [Rule 3] Red-proof manifest rows repointed (5 rows, 3 `chore` commits)**
- The rows were v2-arm-order, v2-exit-monitor-last, v2-row-placeholder-hash, v3-arm-order and v3-row-placeholder-hash. Each row's `file` now names the module its find text moved to, and nothing else in the row changed. The manifest is back at the same 17 failing rows as before.

**6. Unused `db` binding dropped from bot.ts's db import (botLog split `22ad551`).** It had no reader. The other bindings of the same declaration still load the module at the same position, so nothing changes at runtime.

---

**Total deviations:** 6 (1 tool bug caught by the judge, 1 correctness preservation, 3 blocking, 1 cleanup). **Impact:** no trading behavior changed, and no assertion or expected value changed.

### Verify-command adaptations (binding rulings over plan text)

1. **Order:** I followed 27-PLACEMENT.md section 8, not the plan's task order (Task 1's liquidity split came 8th, after the harness, R2, the four infra pieces, the mock commit, affordabilityGate, buyRecord and dexAlert).
2. **Placement:** "`enforceEntryExitAffordability` into src/risk/affordability.ts" became `src/execution/affordabilityGate.ts` (F5, D-30). The `src/execution/*snipe*` passthrough grep ran as written and found nothing.
3. **`npm run format:check` per commit:** each split ran `prettier --write` on the files it touched (the judge ignores layout). `format:check` ran once at the end and passed, following the orchestrator lesson.
4. **Test sets:**
   - I added botWiring and inclusionReconciliation to every Task 2 split's set (two of the six D-29 tests).
   - I added a few single real-path pins to the commits that touch their code: AUD-BUY-011/043/045/050, globalRejection, deliberateHeld, buyIntentKillPoints, buyShutdownDrain, riskAndFees, and AUD-BUY-005/AUD-ANTIRUG-002, whose plain-Node fixtures load the view.
   - The whole AUD-BUY triage family, the real-path family and the fork tests run only at the W2 gate (D-02). The 4 fork files changed by the harness commit were typechecked, not run (they need a mainnet fork).
5. **Task 3's verify has no census step.** I ran the census anyway on both detection splits.
6. **"The listener-count tests named in 27-INVARIANT-BASELINE.json"** means `test/realpath/ordering/sameBlock.test.ts`, which ran as part of `test/realpath/ordering`.
7. **Task 1 accessor:** section 3 names none for the liquidity gates (`v3MintTopic` moves with its only assigner). **Task 3 accessor:** section 3 names none for the listener or poller state. So no extra `refactor` commits.
8. **Bot view type shape:** the one-member intersection uses `// prettier-ignore` (see key-decisions). Without it, the first split commit would fail the judge's composition-type rule.

## Issues Encountered

- `ExperimentalWarning: localStorage is not available` shows up in unit runs. It was already there before this plan (it appears in the 27-05 `twoStageSigint` run output) and it is not a failure.
- After all splits, the source-scanning tests (D-37 class) ran once: 14 unit/integration files (165 tests) and 4 real-path files (147 tests) passed unchanged, so no D-37 helper fix was needed. `check:realpath-mocks` found 0 violations.

## Follow-ups for 27-13 (recorded, not done here)

- **Keep config/legacy.ts before the database:** bot.ts's bare `import './config/legacy.ts';` keeps env validation before the database opens. When bot.ts dissolves into app/, the orchestrator must still load config/legacy.ts before infra/db/connection.ts. A static evaluation-order comparison against c2005645 (as this plan did with a scratch script) is recommended.
- **buyKillChild's path check:** `test/realpath/fixtures/buyKillChild.ts:226-230` still checks that `src/bot.ts` resolves to this repository. The handler now comes from snipeV2/V3 through the view. The check still passes, but bot.ts's deletion in 27-13 must re-target it.
- **Red-proof rows still on src/bot.ts:** the rows on src/bot.ts that already failed (bot-guard-not-first, buy-submit-outside-lock, bot-references-removed-fn, deliberate-not-armed, v3-fee-tier-dropped) and the passing rows on bot.ts's app code need re-targeting when bot.ts is deleted. `ALWAYS_HASHED` in `scripts/red-proof-bot-wiring.ts` names src/bot.ts too.
- **knip and the view:** members that only tests read through the view will need the same `@public` treatment when they move.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- bot.ts holds only the 27-13 app pieces, and the bot view is ready for 27-13's splits (each only extends the composition list).
- The W2 gate should run the full suite, real-path and triage families, recordings, check:smoke and the fork suite over these splits.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*

## Self-Check: PASSED
