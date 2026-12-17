---
phase: 27-domain-restructure-runtime-seams
plan: 11
subsystem: anti-rug, ops, detection
tags: [restructure, split, move, anti-rug, preflight, detection, surfaces]

requires:
  - phase: 27-10
    provides: "the exit surface src/exit/exitEngine.ts that anti-rug's exitTrigger and dryRunOutcomes import (M2)"
  - phase: 27-08
    provides: "preflight's risk parts already extracted to src/risk/ at the old path"
provides:
  - "src/anti-rug/detector.ts reduced to the detector surface: registerSingleton('antiRugDetector', ...), _resetRegistryForTesting, registerAntiRugPosition, startChainAntiRugListener, bindAntiRugArm(registerAntiRugPosition) last, plus named re-exports of the 11 other old exports"
  - "14 detector fragments: detectorLog, chainState, eventState, escape, checkpoints, signals/rules, signals/confirmGate, signals/evaluate, rugEvents, dispatch, subscription, httpPoll, backfill, lifecycle"
  - "src/ops/preflight/ (index.ts pure barrel, common, checks/{rpc,mev,checker,antiRugGate,crossEnv,staleData}, runner)"
  - "src/detection/alphaDrop.ts, src/detection/telegramListener.ts, src/execution/newTokenAlert.ts"
affects: [27-12, 27-13, 27-14, 27-19, 27-26, W2 gate]

actuals:
  tokens: 113184
  tasks: 3
  commits: 28
plan_head_before: 1a0c41de069b09d034b2b642c3aad75b7f427daa
plan_head_after: b7fab1ca389422b485c8dc32bfb868447ea73ff5

tech-stack:
  added: []
  patterns:
    - "Detector surface (27-CONTEXT D-33): the registration home keeps its name and re-exports every old export by name; no src/anti-rug/index.ts"
    - "A fragment one folder deeper (signals/, checks/) gets its import declarations and its lazy import() literals re-relativized to the same targets; the judge normalizes a reference to its resolved target, so the statement hash holds"

key-files:
  created:
    - src/anti-rug/detectorLog.ts
    - src/anti-rug/chainState.ts
    - src/anti-rug/eventState.ts
    - src/anti-rug/escape.ts
    - src/anti-rug/checkpoints.ts
    - src/anti-rug/signals/rules.ts
    - src/anti-rug/signals/confirmGate.ts
    - src/anti-rug/signals/evaluate.ts
    - src/anti-rug/rugEvents.ts
    - src/anti-rug/dispatch.ts
    - src/anti-rug/subscription.ts
    - src/anti-rug/httpPoll.ts
    - src/anti-rug/backfill.ts
    - src/anti-rug/lifecycle.ts
    - src/ops/preflight/common.ts
    - src/ops/preflight/checks/rpc.ts
    - src/ops/preflight/checks/mev.ts
    - src/ops/preflight/checks/checker.ts
    - src/ops/preflight/checks/antiRugGate.ts
    - src/ops/preflight/checks/crossEnv.ts
    - src/ops/preflight/checks/staleData.ts
    - src/ops/preflight/runner.ts
  modified:
    - src/anti-rug/detector.ts
    - src/ops/preflight/index.ts (moved from src/preflight.ts)
    - src/detection/alphaDrop.ts (moved from src/alphaDrop.ts)
    - src/detection/telegramListener.ts (moved from src/telegramListener.ts)
    - src/execution/newTokenAlert.ts (moved from src/newTokenAlert.ts)
    - src/bot.ts (specifiers only)
    - scripts/preflight.ts (specifiers only)
    - scripts/red-proof-conversions.ts
    - test/realpath/harness/world.ts (telegramListener specifier, move commit)

key-decisions:
  - "No src/anti-rug/index.ts (D-33): detector.ts stays the registration home and the detector surface; no importer, vi.mock or world.ts member was re-targeted, and the identity test was not touched"
  - "The detector needed no accessor REFACTOR: 27-PLACEMENT.md section 3 names none for it (evaluateRugSignalsShim moves with both its assigners and its reader into dispatch.ts); preflight has no module-level state"
  - "Lazy import() literals in moved statements are re-relativized to the same target when a fragment lands one folder deeper (checks/antiRugGate.ts, checks/staleData.ts); the db module is still loaded only inside the check (AUD-DB-026)"
  - "Three separate move commits for alphaDrop, telegramListener and newTokenAlert (one move per commit)"

patterns-established:
  - "Split helper (scratch, not committed) supports fragments in subfolders of the source's folder: import declarations and import()/typeof import() literals are re-relativized to the same targets"

requirements-completed: [STRUCT-01, STRUCT-02, STRUCT-03]

coverage:
  - id: D1
    description: "The anti-rug detector is dissolved into the 14 section 2.3 modules behind the detector surface src/anti-rug/detector.ts, which keeps registerSingleton('antiRugDetector', ...) and bindAntiRugArm(registerAntiRugPosition) as its last statement"
    requirement: STRUCT-01
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-11 (14 detector splits PASS split)"
        status: pass
      - kind: unit
        ref: "test/unit/anti-rug + test/integration/anti-rug (12 files, 106 tests) at every detector split"
        status: pass
      - kind: integration
        ref: "test/realpath/ordering + test/realpath/antiRugArmUnbound.test.ts (4 files, 17 tests; identity.test.ts names detector.ts) at every detector split"
        status: pass
    human_judgment: false
  - id: D2
    description: "The evaluateRugSignals seam, its setter, its reader dispatchEvent and the load-time assignment live together in src/anti-rug/dispatch.ts; bindAntiRugArm still runs when the detector loads (D-21)"
    requirement: STRUCT-02
    verification:
      - kind: integration
        ref: "test/realpath/antiRugArmUnbound.test.ts; test/integration/anti-rug/wsReconnectBackfill.test.ts"
        status: pass
      - kind: other
        ref: "git grep -n \"bindAntiRugArm(registerAntiRugPosition)\" -- src (one code line, src/anti-rug/detector.ts:430)"
        status: pass
    human_judgment: false
  - id: D3
    description: "src/preflight.ts is gone; the checks, runner and pure barrel live under src/ops/preflight/ and scripts/preflight.ts imports the barrel; npm run preflight stays read-only"
    requirement: STRUCT-02
    verification:
      - kind: unit
        ref: "test/unit/preflight + test/integration/preflightCli.test.ts (with telegramListener/newTokenAlert unit tests: 11 files, 100 tests) at every preflight commit"
        status: pass
      - kind: integration
        ref: "test/realpath/preflightKeys.test.ts (5 tests) and npm run check:smoke (43 of 43) at every preflight commit"
        status: pass
    human_judgment: false
  - id: D4
    description: "alphaDrop and telegramListener live in src/detection/, newTokenAlert in src/execution/ (27-PLACEMENT F4, D-30)"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-11 (3 PASS move)"
        status: pass
      - kind: unit
        ref: "test/unit/telegramListener.test.ts, test/unit/newTokenAlert.test.ts; test/realpath/ordering after the world.ts specifier change (16 tests)"
        status: pass
    human_judgment: false

duration: 34min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 11: Anti-rug Detector, Preflight and Detection Inputs Summary

**The 2,244-line anti-rug detector is split into 14 modules under 400 lines each, behind `src/anti-rug/detector.ts`. That file stays the guarded registration home and keeps `bindAntiRugArm` as its last statement. Preflight moved to `src/ops/preflight/` as a pure barrel over 8 check and runner modules. `alphaDrop` and `telegramListener` moved to `detection/`, and `newTokenAlert` to `execution/`. The 28 commits all pass the restructure judge, and the signing census is unchanged.**

## Performance

- **Duration:** 34 min
- **Started:** 2026-12-17T03:09:29Z
- **Completed:** 2026-12-17T03:43:09Z
- **Tasks:** 3
- **Files changed:** 63 (22 new modules, 4 moves, specifier-only edits in src/bot.ts, scripts and tests)

## Accomplishments

- The detector (2,244 code lines) is now a 173-line surface: `registerSingleton('antiRugDetector', ...)`, `_resetRegistryForTesting`, `registerAntiRugPosition`, `startChainAntiRugListener` and `bindAntiRugArm(registerAntiRugPosition)` (the last statement), plus named re-exports of the 11 other old exports. All 14 old exports are still reachable. Nothing but imports and re-exports comes before `registerSingleton` (C3).
- The per-chain state sits one module below the guarded home (`chainState.ts`, D-34). Shared maps keep their sibling writers (D-35): for example, `_resetRegistryForTesting` still clears `chainState`, `checkpoints`, `rugEventTickers`, `pendingV3Burn` and the two Sets from the detector.
- `evaluateRugSignalsShim`, its setter, its reader `dispatchEvent` and the load-time assignment E4 are all in `dispatch.ts` (ARCHITECTURE Pattern 2).
- M2 holds: in anti-rug, only `exitTrigger.ts` and `dryRunOutcomes.ts` import exit, and only through `exit/exitEngine.ts`. R-FRAGMENT holds: no detector fragment is imported from outside the detector's own files.
- Preflight: one move, then 8 splits in section 8 order. `src/ops/preflight/index.ts` ends as a pure barrel of the old preflight exports, with the risk members included. `scripts/preflight.ts` imports it.
- Three moves into `detection/` and `execution/`. Every edge they bring is allowed by the section 6.1 matrix.

## Task Commits

Every commit was judged with `node scripts/check-restructure-commit.ts --rev HEAD` right after it was made, and again together with `--plan 27-11` at the end (28 judged, 0 failed). `npm run check:cycles` reported no dependency violations after each commit.

**Task 1 (tracer): the first detector extraction** (adapted per D-33, see below)
1. `5515c425` PASS split: detectorLog (log, alertQuietly)

Tracer gate: the adapted verify passed on this commit (judge, typecheck, check:vi-mock, census, 106 anti-rug and 17 ordering tests), so the remaining extractions went ahead.

**Task 2: the rest of the detector**
2. `b8b5fac0` PASS split: chainState
3. `839d1378` PASS split: eventState
4. `188cbed2` PASS split: escape
5. `eaff6d15` PASS split: checkpoints
6. `c2ce49c0` PASS split: signals/rules
7. `bfc592e0` PASS split: signals/confirmGate (scheduleConfirmBlocksGate moved whole; its break-up is in 27-26)
8. `8e2654c3` PASS split: signals/evaluate
9. `060168d2` PASS split: rugEvents
10. `a4bf31b2` PASS split: dispatch (the seam, setter, reader and E4)
11. `df5c7692` PASS split: subscription
12. `278ed373` PASS split: httpPoll
13. `42b6958e` PASS split: backfill
14. `402cb223` PASS split: lifecycle (the detector is now the surface)
15. `b884ca24` PASS none: docs, the comment on the evaluator seam's load-time assignment

**Task 3: preflight into ops/preflight; inputs into detection/execution**
16. `4f54c190` PASS move: preflight to src/ops/preflight/index.ts (99 references in 31 files)
17. `4914784e` PASS split: common
18. `8da44d52` PASS split: checks/rpc
19. `7630fea9` PASS split: checks/mev
20. `f6830a60` PASS split: checks/checker
21. `5b751bd8` PASS split: checks/antiRugGate (lazy `import()` re-relativized)
22. `f516bf20` PASS split: checks/crossEnv
23. `7ebdd948` PASS split: checks/staleData (lazy `import()` re-relativized)
24. `5ef643b7` PASS split: runner (index.ts is now a pure barrel)
25. `979528d7` PASS none: chore, the red-proof `lock-import-preflight-src` row follows the split
26. `eb380a67` PASS move: alphaDrop to src/detection/
27. `a65216fd` PASS move: telegramListener to src/detection/ (with world.ts's specifier)
28. `b7fab1ca` PASS move: newTokenAlert to src/execution/

## New modules and their code lines (`node scripts/check-sizes.ts --print`)

| Module | Code lines |
|---|---:|
| src/anti-rug/detector.ts (surface) | 173 |
| src/anti-rug/detectorLog.ts | 14 |
| src/anti-rug/chainState.ts | 132 |
| src/anti-rug/eventState.ts | 86 |
| src/anti-rug/escape.ts | 174 |
| src/anti-rug/checkpoints.ts | 65 |
| src/anti-rug/signals/rules.ts | 196 |
| src/anti-rug/signals/confirmGate.ts | 189 |
| src/anti-rug/signals/evaluate.ts | 331 |
| src/anti-rug/rugEvents.ts | 181 |
| src/anti-rug/dispatch.ts | 81 |
| src/anti-rug/subscription.ts | 164 |
| src/anti-rug/httpPoll.ts | 169 |
| src/anti-rug/backfill.ts | 273 |
| src/anti-rug/lifecycle.ts | 138 |
| src/ops/preflight/index.ts (barrel) | 11 |
| src/ops/preflight/common.ts | 6 |
| src/ops/preflight/checks/rpc.ts | 54 |
| src/ops/preflight/checks/mev.ts | 32 |
| src/ops/preflight/checks/checker.ts | 35 |
| src/ops/preflight/checks/antiRugGate.ts | 74 |
| src/ops/preflight/checks/crossEnv.ts | 86 |
| src/ops/preflight/checks/staleData.ts | 40 |
| src/ops/preflight/runner.ts | 152 |
| src/detection/alphaDrop.ts (moved) | 97 |
| src/detection/telegramListener.ts (moved) | 179 |

Every anti-rug and ops/preflight module is under 400 code lines. The largest function is still `scheduleConfirmBlocksGate` (146), whose break-up is in 27-26.

## Verify adaptations (27-CONTEXT D-33 and the orchestrator's rulings)

1. **Task 1 `<verify>` `test -f src/anti-rug/index.ts`** was replaced by `test ! -e src/anti-rug/index.ts && test -f src/anti-rug/detector.ts` (D-33: no anti-rug barrel). Result: no index.ts, and the detector is the surface. The rest of the verify ran as written.
2. **Task 1 action "move the detector first if section 4/5 gives another path"** did not apply: sections 4 and 5 keep it at `src/anti-rug/detector.ts`.
3. **Task 1 action "split(27-11): add src/anti-rug/index.ts as a pure barrel and re-target every importer, vi.mock and world.ts's DetectorModule to it"** was not done (D-33). Importers, the 12 detector `vi.mock`s and `world.ts`'s `Graph.detector` keep `anti-rug/detector.ts`, so `identity.test.ts` (C1/C2) holds with no edit.
4. **Task 1 acceptance "the judge shows the barrel commit and the first extraction as PASS split"** was checked as "the first extraction is PASS split" (`5515c425`), since there is no barrel commit.
5. **must_haves artifact `src/anti-rug/index.ts` and key_link world.ts → anti-rug/index.ts** were read as `src/anti-rug/detector.ts` (the surface). world.ts's detector member is unchanged.
6. **must_haves "registerSingleton('antiRugDetector', …) in the module identity.test.ts names"**: the call stays in `detector.ts`, the module identity.test.ts names. The identity test passed at every detector split.
7. **The "accessor REFACTOR" steps in Tasks 1, 2 and 3** had nothing to do: 27-PLACEMENT.md section 3 names no accessor for the detector or preflight. So there are no `refactor(27-11):` commits.
8. **"Before committing: npm run format:check"** became: prettier `--write` on the commit's changed `src/` files (`--check` for moves) before each commit, and the full `npm run format:check` once at the end (clean), as the orchestrator directed.
9. **Per-commit checks** were the plan's named checks plus `check:census` at every commit (the orchestrator's money-path rule). The census stayed at 17 sites, 15 locked, floor 17, with the 2 unlocked rows in `scripts/recover-sell-ladys.ts` unchanged, and its per-site list was identical to the baseline at every commit.
10. **Task 3**: the plan's verify ran as written at every preflight and move commit. I added one `test/realpath/ordering` run (3 files, 16 tests, green) after the telegramListener move, because that commit changed `test/realpath/harness/world.ts`.
11. **Plan `<verification>`**: `node scripts/check-restructure-commit.ts --plan 27-11` printed only PASS lines (28 of 28). Typecheck, check:vi-mock and check:smoke passed at the last commit (`b7fab1ca`).

## Decisions Made

- No anti-rug barrel; the detector stays the surface (D-33). The detector re-exports by name, never with `export *`.
- The comment on the E4 assignment pointed "above" at an evaluator that now lives in another module. I corrected it in its own `docs` commit, following 27-10's `b9a1f290` precedent. No other comment was changed. Comments and descriptive text that name old paths (for example `src/preflight.ts` in test comments, and the `preflightDbChild.ts:40` error text) are left as they are.
- One move per commit for the three input files.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The split tool's specifiers for fragments in a subfolder**
- **Found during:** Task 2 (signals/rules) and Task 3 (checks/antiRugGate)
- **Issue:** The scratch split helper from 27-10 only handled fragments in the source's own folder. For `signals/` and `checks/` it would have copied `../infra/...` specifiers unchanged, and it did not create the folder. The first attempt at `checks/antiRugGate` failed typecheck because the moved check's lazy `import('../../infra/db/index.ts')` pointed one folder too shallow. The gate was red, so nothing was committed. The attempt was reverted (only that commit's two files).
- **Fix:** The helper (scratch, not committed, D-02) now re-relativizes import declarations and `import()`/`typeof import()` literals to the same target, and creates the folder. The judge normalizes each reference to its resolved target (`«ref:src/infra/db/index.ts»`), so the moved statements keep their hashes; both commits judged PASS split. The db module is still loaded lazily inside the check, so `npm run preflight` stays read-only (AUD-DB-026). The antiRugGate commit message was amended before anything else was committed, to record the re-relativized literal. The commit was judged again afterwards (PASS).
- **Files modified:** src/ops/preflight/checks/antiRugGate.ts, src/ops/preflight/checks/staleData.ts
- **Committed in:** `5b751bd8`, `7ebdd948`

**2. [Rule 3 - Blocking] The red-proof preflight lock-import row**
- **Found during:** Task 3 (after the runner split)
- **Issue:** `lock-import-preflight-src` anchored on `import { sendTelegramAlert } from './infra/notifier.ts';` in `src/preflight.ts`. The codemod rewrote the row's path to `src/ops/preflight/index.ts`, but the anchor text moved to `runner.ts` with deeper specifiers, so `--check-manifest` reported 18 failing rows.
- **Fix:** The row now targets `src/ops/preflight/runner.ts`, with the moved line's specifiers for both the anchor and the inserted processLock import. It is a separate `chore` commit, as 27-10 did. `--check-manifest` is back at the same 17 pre-existing failing rows (Phase 29 HYG-03).
- **Committed in:** `979528d7`

**3. [Note] Unused type import dropped**
- `LpBaselineRow` appeared only on the detector's `./types.ts` import line at the plan base (it was unused). The split helper emits only the bindings each module uses, so the first split dropped it. The judge excludes import declarations. Recorded in `5515c425`'s message.

---

**Total deviations:** 2 auto-fixed (both Rule 3), plus 1 note.
**Impact on plan:** Neither changed behavior. Every statement moved verbatim, and the only text that changed was specifiers re-targeted to the same modules.

## Issues Encountered

- **Pin-guard FATAL from my own driver script, not a checkout mismatch.** My first preflight step driver ran `root-pin-27.sh` before changing into the project. It ran from the scratchpad folder, which is not a git checkout, so the guard stopped at `actual-capture` ("not a git repository"). The guard exits before the split, so nothing was written. Every other guard run came from the project root and passed: before each split, each commit, the Edit calls and the amend. I fixed the driver to run the guard from the project root, as the rule requires ("from the same cwd as the write/commit"), and did not halt. This is reported here so the orchestrator can decide whether that reading of the HALT rule was right.
- No findings (D-13): no capital-safety or non-capital bug was seen. No forbidden edge, no cycle, no census change.

## Known Stubs

None.

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- 27-12 can start: `src/bot.ts` now imports `./ops/preflight/index.ts`, `./detection/telegramListener.ts` and `./execution/newTokenAlert.ts`. The six preflight mock factories (F6) still mock the preflight surface, now at its new path. Their extra `risk/affordability.ts` mock is 27-12's `test(27-12)` commit (D-29).
- The anti-rug real-path triage family runs once, in the W2 gate's full suite (plan Task 2; CONTEXT D-02).

## Self-Check: PASSED

- All 22 created modules and the 4 moved files exist. `src/preflight.ts`, `src/alphaDrop.ts`, `src/telegramListener.ts`, `src/newTokenAlert.ts` and `src/anti-rug/index.ts` do not exist.
- All 28 commits are ancestors of HEAD (`git rev-list --count 1a0c41de..HEAD` = 28).

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
