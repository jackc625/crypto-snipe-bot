---
phase: 27-domain-restructure-runtime-seams
plan: 10
subsystem: exit
tags: [restructure, exit-engine, verbatim-split, late-bound-binding, registerSingleton, signing-census]

requires:
  - phase: 27-09
    provides: W1 full gate passed at 7c34d47c (2709/2709, 158 recordings equal, census 17/15/17)
  - phase: 27-04
    provides: 27-PLACEMENT.md split map 2.2, R1, registration homes, surfaces (approved D-27, D-32 to D-36)
provides:
  - src/exitEngine.ts dissolved into 22 src/exit/ modules plus the exit surface src/exit/exitEngine.ts
  - the late-bound monitor re-arm (R1, src/exit/monitorArm.ts, bound by src/exit/monitor.ts; E5)
  - a unit pin of the re-arm's unbound rejection (test/unit/exitEngine/monitorArm.test.ts)
affects: [27-11, 27-12, 27-14, 27-29, 27-30, phase-29-HYG-03]

actuals:
  tokens: 210000
  tasks: 3
  commits: 28

plan_head_before: 4a87a158fdf9306d6af7a992762a4097d38bdd23
plan_head_after: 52d598bacb989995e81bd0603f88edc1a8dc20e3

tech-stack:
  added: []
  patterns:
    - "Surface instead of barrel: the registration home keeps registerSingleton plus named re-exports of every old export (D-33)"
    - "Late-bound arm: a let binding set by a bind call that the bound module runs as its last statement; an unbound call rejects with a named code (R1, second after bindAntiRugArm)"

key-files:
  created:
    - src/exit/log.ts
    - src/exit/monitorArm.ts
    - src/exit/sellPolicy.ts
    - src/exit/config.ts
    - src/exit/pricing.ts
    - src/exit/attemptRecorder.ts
    - src/exit/strategyMath.ts
    - src/exit/sellTx.ts
    - src/exit/liveState.ts
    - src/exit/reorg.ts
    - src/exit/sellFloor.ts
    - src/exit/positionMemory.ts
    - src/exit/publicFallbackV2.ts
    - src/exit/publicFallbackV3.ts
    - src/exit/nonClosing.ts
    - src/exit/attemptRecord.ts
    - src/exit/attempts.ts
    - src/exit/fullSell.ts
    - src/exit/partialSell.ts
    - src/exit/worker.ts
    - src/exit/pollStrategy.ts
    - src/exit/monitor.ts
    - test/unit/exitEngine/monitorArm.test.ts
  modified:
    - src/exit/exitEngine.ts (moved from src/exitEngine.ts; now the exit surface)
    - test/realpath/ordering/identity.test.ts (move commit only)
    - test/realpath/harness/world.ts (move commit only)
    - test/unit/guards/singleton.test.ts
    - scripts/red-proof-conversions.ts

key-decisions:
  - "No src/exit/index.ts: the exit surface is src/exit/exitEngine.ts (registerSingleton plus named re-exports of all 75 old exports), per D-33; importers and the 22 exit-engine vi.mock calls changed only in the move commit"
  - "R1 routes the six re-arm calls in restoreHeldAfterReorg (2), handleNonClosingExit (2), routinePausedSkip and rearmPollIfHeld through armResumeExitMonitor/armStartExitMonitor; unbound they reject with EXIT_MONITOR_ARM_UNBOUND; bound they return the monitor function's own promise"
  - "monitorArm.ts was extracted second (after log), not with the monitor at the end: reorg and nonClosing import it, and a fragment is extracted only after every fragment it imports (27-PLACEMENT 2.0 rule 2)"
  - "anti-rug keeps importing exit only through the surface (exitTrigger.ts, dryRunOutcomes.ts; M2): the plan's narrow-edge re-targets are superseded"
  - "The red-proof 'reason' rows now name the fragment that holds each find text; the reasonRow helper takes the file as its first argument"

patterns-established:
  - "Repeated keep-mode splits of one file: each split adds named re-exports of only the originally exported names; a comment on an import declaration stays with the module that keeps the import"

requirements-completed: [STRUCT-01, STRUCT-02, STRUCT-03]

coverage:
  - id: D1
    description: "src/exitEngine.ts is gone; its 184 top-level statements live in 22 exit/ fragments plus the surface, by one pure move and 22 verbatim splits"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --plan 27-10 (28 commits judged, 0 failed: 1 PASS move, 22 PASS split, 5 PASS none)"
        status: pass
      - kind: other
        ref: "test ! -e src/exitEngine.ts && test ! -e src/exit/index.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The exit surface src/exit/exitEngine.ts holds registerSingleton('exitEngine', ...) and the same 75 exports as the old file; the identity test names it and passes"
    requirement: STRUCT-01
    verification:
      - kind: integration
        ref: "test/realpath/ordering (identity.test.ts, boot.test.ts, sameBlock.test.ts) + test/realpath/antiRugArmUnbound.test.ts: 4 files, 17 tests, every src commit"
        status: pass
      - kind: other
        ref: "exportedNames(old src/exitEngine.ts at 4a87a158) vs exportedNames(src/exit/exitEngine.ts): 75 vs 75, none missing, none extra"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every split keeps the six exit signing sites locked; the census stays 17 sites, 15 locked, floor 17, the unlocked list unchanged"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-signing-census.ts --print after every src commit, summarized and diffed against the 27-10 baseline with exit file names folded"
        status: pass
    human_judgment: false
  - id: D4
    description: "R1: the sell paths re-arm the monitor through a late-bound binding that fails loudly when unbound and is behavior-neutral when bound"
    requirement: STRUCT-01
    verification:
      - kind: unit
        ref: "test/unit/exitEngine/monitorArm.test.ts (3 tests)"
        status: pass
      - kind: integration
        ref: "the nine re-arm pins (AUD-API-004, AUD-EXIT-001/007/008/014/020/033, AUD-TX-012/031): 9 files, 62 tests, on the R1 commit"
        status: pass
      - kind: unit
        ref: "exit test set (test/unit/exitEngine*.ts, test/unit/exitEngine/, test/unit/anti-rug, test/integration/exitMonitor.test.ts) on every src commit: 26 files, 217 tests"
        status: pass
    human_judgment: false

duration: 34min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 10: Dissolve the Exit Engine Summary

**The exit engine moved whole to src/exit/exitEngine.ts and was split verbatim into 22 exit modules. One late-bound monitor re-arm (R1) removed the call cycle that blocked the splits. The old path now holds only registerSingleton('exitEngine', ...) and named re-exports of all 75 old exports. The census stayed at 17 sites, 15 locked, after every commit.**

## Performance

- **Duration:** 34 min
- **Started:** 2026-12-17T02:31:10Z
- **Completed:** 2026-12-17T03:05:00Z
- **Tasks:** 3 (all, with the D-32/D-33 amendments)
- **Files modified:** 79 (22 new exit modules, the moved surface, 55 importer/test files in the move commit, the singleton test, one new test, the red-proof script)

## Accomplishments

- `src/exitEngine.ts` (4,534 code lines, 184 top-level statements) is gone. One `move` commit took it whole to its registration home `src/exit/exitEngine.ts`. That commit changed the identity test's plain and `?realpath-second-copy` specifiers, `world.ts`'s `Graph.exitEngine` and all 162 references in 55 files.
- REFACTOR R1 (D-32): the six monitor re-arm calls go through `armResumeExitMonitor`/`armStartExitMonitor` in `src/exit/monitorArm.ts`. They are bound by `bindExitMonitorArm({ resumeExitMonitor, startExitMonitor })`, which is the last statement of `src/exit/monitor.ts` (E5). An unbound call rejects with `EXIT_MONITOR_ARM_UNBOUND`. A unit test pins that rejection and the bound pass-through.
- 22 verbatim `split` commits, one module each, in the section 8 order (monitorArm moved earlier, see Deviations). Every commit got PASS from the judge, and every commit passed typecheck, check:vi-mock, the census, check:cycles, the exit tests and test/realpath/ordering.
- The surface is exactly what D-33 describes: no `src/exit/index.ts`. No importer outside `exit/` changed after the move commit, and no `vi.mock`/`vi.doMock` factory body changed. anti-rug imports exit only through the surface, from `exitTrigger.ts` and `dryRunOutcomes.ts` (M2).

## Task Commits

All judged by `node scripts/check-restructure-commit.ts` (the whole set: `--plan 27-10`, 28 commits, 0 failed). Census line after every `src/` commit: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; excluded 0 by auditor and 53 by census; message-signing 1; 0 problem(s)` (src file count 126 → 148). Unlocked list unchanged: `scripts/recover-sell-ladys.ts main` ×2.

**Task 1 (tracer): move, R1, and the leaf splits up to the strategy math**

| # | Commit | Judge | Exit signing sites (file: count, all locked) |
|---|---|---|---|
| 1 | `55fa9e4` move(27-10): exitEngine to src/exit/exitEngine.ts | PASS move | exitEngine.ts: 6 |
| 2 | `4ac0879` test(27-10): follow the exit engine move in the singleton test's casing alias | PASS none | (no src change) |
| 3 | `0e19690` refactor(27-10): route the sell paths' monitor re-arm through a late-bound binding (R1) | PASS none | exitEngine.ts: 6 |
| 4 | `92032ca` split(27-10): ... log child and the unawaited alert → `log.ts` | PASS split | exitEngine.ts: 6 |
| 5 | `b9024ee` split(27-10): ... late-bound monitor re-arm → `monitorArm.ts` | PASS split | exitEngine.ts: 6 |
| 6 | `36f479b` test(27-10): pin the exit monitor re-arm's unbound rejection and bound pass-through | PASS none | (no src change) |
| 7 | `ebcfc2c` split(27-10): ... sell policy settings → `sellPolicy.ts` | PASS split | exitEngine.ts: 6 |
| 8 | `d0ba4d8` split(27-10): ... exit config → `config.ts` | PASS split | exitEngine.ts: 6 |
| 9 | `931bdfb` split(27-10): ... exit price queries → `pricing.ts` | PASS split | exitEngine.ts: 6 |
| 10 | `2925165` split(27-10): ... exit attempt recorder → `attemptRecorder.ts` | PASS split | exitEngine.ts: 6 |
| 11 | `ecb669c` split(27-10): ... strategy math and state serialization → `strategyMath.ts` | PASS split | exitEngine.ts: 6 |

Tracer gate (auto, end-of-phase): `test ! -e src/exitEngine.ts && test ! -e src/exit/index.ts` and `--plan 27-10` (11 commits, all PASS) passed. Typecheck, check:vi-mock, the census and the named tests had passed on that same tree just before commit `ecb669c`. Tracer verified end-to-end, expanding.

**Task 2: the sell machinery**

| # | Commit | Judge | Exit signing sites |
|---|---|---|---|
| 12 | `4c72ea7` split(27-10): ... sell transaction builders and senders → `sellTx.ts` | PASS split | exitEngine.ts: 6 |
| 13 | `a03869c` split(27-10): ... live exit state → `liveState.ts` | PASS split | exitEngine.ts: 6 |
| 14 | `498ab92` split(27-10): ... reorged-sell repair → `reorg.ts` | PASS split | exitEngine.ts: 6 |
| 15 | `4f8a285` split(27-10): ... sell floor and quote-failure streaks → `sellFloor.ts` | PASS split | exitEngine.ts: 6 |
| 16 | `051b3af` split(27-10): ... position memory and close teardown → `positionMemory.ts` | PASS split | exitEngine.ts: 6 |
| 17 | `3dd15e6` split(27-10): ... V2 public fallback sell → `publicFallbackV2.ts` | PASS split | publicFallbackV2.ts: 3, exitEngine.ts: 3 |
| 18 | `7b10592` split(27-10): ... V3 public fallback sell → `publicFallbackV3.ts` | PASS split | publicFallbackV2.ts: 3, publicFallbackV3.ts: 3 |
| 19 | `8c94335` split(27-10): ... non-closing exit handling → `nonClosing.ts` | PASS split | V2: 3, V3: 3 |
| 20 | `9e9fdaf` split(27-10): ... chain-truth exit attempt record → `attemptRecord.ts` | PASS split | V2: 3, V3: 3 |
| 21 | `f173905` split(27-10): ... exit attempt watch and reconciliation → `attempts.ts` | PASS split | V2: 3, V3: 3 |
| 22 | `a13216d` split(27-10): ... full sell → `fullSell.ts` | PASS split | V2: 3, V3: 3 |

**Task 3: partial sell, worker, poll strategy, monitor**

| # | Commit | Judge | Exit signing sites |
|---|---|---|---|
| 23 | `cf09dfb` split(27-10): ... partial sell → `partialSell.ts` | PASS split | V2: 3, V3: 3 |
| 24 | `a2872d6` split(27-10): ... exit worker → `worker.ts` | PASS split | V2: 3, V3: 3 |
| 25 | `cafb696` split(27-10): ... exit poll strategy → `pollStrategy.ts` | PASS split | V2: 3, V3: 3 |
| 26 | `c4b6cee` split(27-10): ... exit monitor → `monitor.ts` | PASS split | V2: 3, V3: 3 |
| 27 | `b9a1f29` docs(27-10): correct the R1 bind call's comment after the monitor split | PASS none | V2: 3, V3: 3 |
| 28 | `52d598b` chore(27-10): follow the exit splits in the red-proof antiRugReason rows | PASS none | (no src change) |

**Plan metadata:** the `docs(27-10)` SUMMARY commit and the state/roadmap commit follow this file.

## Exit module sizes (`node scripts/check-sizes.ts --print`, code lines)

| Module | Code lines | Module | Code lines |
|---|---:|---|---:|
| `fullSell.ts` | **946** (over 400 until 27-29; `fullSellLocked` 722) | `sellFloor.ts` | 214 |
| `partialSell.ts` | **459** (over 400 until 27-30; `executePartialSell` 417) | `monitor.ts` | 207 |
| `sellTx.ts` | 302 | `strategyMath.ts` | 194 |
| `publicFallbackV2.ts` | 266 | `attemptRecorder.ts` | 192 |
| `pollStrategy.ts` | 265 | `reorg.ts` | 146 |
| `attempts.ts` | 252 | `worker.ts` | 116 |
| `nonClosing.ts` | 244 | `pricing.ts` | 95 |
| `positionMemory.ts` | 244 | `exitBudget.ts` (27-06, unchanged) | 81 |
| `publicFallbackV3.ts` | 240 | `config.ts` | 57 |
| `attemptRecord.ts` | 230 | `liveState.ts`, `sellPolicy.ts` | 49, 49 |
| `monitorArm.ts` | 48 | `exitEngine.ts` (surface) | 45 |
| `log.ts` | 14 | | |

Every exit module except the full-sell and partial-sell homes is under 400 (Task 3 acceptance). `git grep -n "registerSingleton('exitEngine'" -- src` names only `src/exit/exitEngine.ts:53`, the module `identity.test.ts` loads.

## Verify adaptations (D-32/D-33 over the plan text)

1. Task 1 verify `test -f src/exit/index.ts` became `test ! -e src/exit/index.ts` (D-33: no barrel). Ran it: pass.
2. Task 1 step (2), the barrel commit and the re-target of importers, mocks and `world.ts` to it, was not done (D-33). Importers outside `exit/`, all 22 exit-engine `vi.mock`/`vi.doMock` calls and `world.ts`'s `ExitEngineModule` changed only in the move commit and point at the surface `src/exit/exitEngine.ts`.
3. Task 1 acceptance "identity.test.ts names the registration-home module, not the barrel": it names `src/exit/exitEngine.ts`, the home and surface, and passes on every commit.
4. Task 2 action/acceptance "re-target the anti-rug exit trigger's import and the exitTrigger test's vi.mock to the full-sell module", and the `key_links` pattern `executeFullSell` from `exitTrigger.ts` to `src/exit/`: superseded by M2/D-33. `exitTrigger.ts:59` imports `executeFullSell, exitGiveUpMs` from `../exit/exitEngine.ts`, and the exitTrigger tests' mock is unchanged.
5. Task 3 "re-target the dry-run outcomes' import to the live-state and pricing leaves (M2)": superseded by M2/D-33. `dryRunOutcomes.ts:26` keeps importing `liveExitState, probePricePerToken` from the surface.
6. Task 3 "the home module ends with registerSingleton with the state it guards": per D-33/D-34 the home ends with `registerSingleton('exitEngine', ...)` plus named re-exports of all 75 old exports. The worker state sits one module below, in `worker.ts`.
7. `must_haves.artifacts` `src/exit/index.ts` and the `world.ts → src/exit/index.ts` key link: the artifact is the surface `src/exit/exitEngine.ts`, and `world.ts` points at it.
8. The plan's per-commit `npm run format:check`: each split ran prettier `--write` on the files it touched before the gate (token-neutral, the judge ignores layout). `npm run format:check` and `npm run knip` ran once at the end, both clean (orchestrator lesson).
9. The per-commit exit test set was the union of the three tasks' lists: `test/unit/exitEngine.test.ts`, `exitEngineSell.test.ts`, `exitEngineZeroBalance.test.ts`, `test/unit/exitEngine/`, all of `test/unit/anti-rug/` (a superset of `exitTrigger.test.ts`), `test/integration/exitMonitor.test.ts`, then `test/realpath/ordering` plus `test/realpath/antiRugArmUnbound.test.ts`. The plan's Task 2 acceptance "six exit signing sites under exit/ modules, all locked" holds: 3 in `publicFallbackV2.ts`, 3 in `publicFallbackV3.ts`.

## Files Created/Modified

- `src/exit/exitEngine.ts`: the exit surface. It holds `registerSingleton('exitEngine', import.meta.filename, EPOCH)` and named re-exports of every old export.
- `src/exit/{log,monitorArm,sellPolicy,config,pricing,attemptRecorder,strategyMath,sellTx,liveState,reorg,sellFloor,positionMemory,publicFallbackV2,publicFallbackV3,nonClosing,attemptRecord,attempts,fullSell,partialSell,worker,pollStrategy,monitor}.ts`: the fragments, with the statements 27-PLACEMENT.md section 2.2 lists, verbatim.
- `test/unit/exitEngine/monitorArm.test.ts`: the R1 arm pin.
- `test/unit/guards/singleton.test.ts`: the casing-alias import follows the move.
- `scripts/red-proof-conversions.ts`: the five `reason` rows name the fragment holding their find text.

## Decisions Made

- Split tooling: a scratch helper (not committed, D-02) adapted from the 27-07 split tool. It supports repeated keep-mode splits of one file. It emits import declarations per original declaration with only the needed bindings. An all-type selection becomes `import type`. A comment on an import declaration stays with the module that keeps that import: the anti-rug registry import's comment moved to `positionMemory.ts` with `unsubscribeAntiRug`. The helper refuses a fragment that would import the surface (a cycle).
- R1 shape mirrors `bindAntiRugArm`/`armAntiRugPosition`. The arm types are spelled out (not `typeof resumeExitMonitor`), so `monitorArm.ts` has no type edge back to the monitor.
- Import-time order: after the splits the fragments (including `exitConfig = buildExitConfig()`, `new ExitWorker()` and the bind call) evaluate before the surface body's `registerSingleton`. A second copy of the surface reuses the loaded fragments and throws before doing anything (C3; D-34 accepts the one-module-below placement).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The singleton test's casing alias named the old path**
- **Found during:** Task 1 (move); the codemod listed `test/unit/guards/singleton.test.ts:47` as a manual check.
- **Issue:** `import('../../../src/ExitEngine.ts')` no longer resolved, so the alias row failed (1 of 43).
- **Fix:** It now names `src/exit/ExitEngine.ts`, in its own `test(27-10):` commit. No assertion changed. It failed before the edit and passed 43/43 after.
- **Committed in:** `4ac0879`

**2. [Rule 3 - Blocking] monitorArm extracted before the reorg and non-closing fragments**
- **Found during:** Task 1. Section 8 lists `monitor` (with `monitorArm`) last, but `reorg.ts` and `nonClosing.ts` call through the arm, and section 2.0 rule 2 (binding) extracts a fragment only after every fragment it imports.
- **Fix:** `monitorArm.ts` was the second split. The bind call stayed with the monitor code until the monitor split.
- **Committed in:** `b9024ee`

**3. [Rule 2 - Missing critical] A test for R1's loud failure**
- **Found during:** Task 1. D-32 requires the arm to fail loudly with a named error when unbound. Nothing pinned it (no composition can be unbound).
- **Fix:** `test/unit/exitEngine/monitorArm.test.ts` loads `monitorArm.ts` alone. It checks that both arm calls reject with `EXIT_MONITOR_ARM_UNBOUND` and that a bound arm returns the bound function's own promise with the caller's arguments. It mirrors `test/unit/anti-rug/registryArm.test.ts`.
- **Committed in:** `36f479b`

**4. [Rule 1 - Bug] The R1 bind call's comment went stale after the monitor split**
- **Found during:** Task 3. The comment said the bind call "comes after registerSingleton". After the split it is in `monitor.ts`, which evaluates before the surface body.
- **Fix:** A comment-only `docs(27-10):` commit now gives the reason that still holds: a refused second copy reuses the loaded monitor module.
- **Committed in:** `b9a1f29`

**5. [Rule 3 - Blocking] Red-proof rows named the surface after their find texts moved**
- **Found during:** final checks. `--check-manifest` went from 17 to 21 failing rows. `reason-union-drops-antirug`, `antirug-gas-dropped`, `gas-on-every-reason` and `partial-unsubscribes` named `src/exit/exitEngine.ts`.
- **Fix:** `reasonRow` takes the file. Each row names the fragment holding its find text, and `multiplier-not-threaded` (pre-existing failure) names `fullSell.ts`, where its call lives. `--check-manifest` is back to the same 17 pre-existing rows (16 non-exit plus `multiplier-not-threaded`, whose find text was already absent at `4a87a158`).
- **Committed in:** `52d598b`

---

**Total deviations:** 5 auto-fixed (1 bug, 1 missing critical, 3 blocking).
**Impact on plan:** None changes trading behavior. Each is its own non-split commit, so no split carries a non-verbatim change.

## Issues Encountered

- After the commit 5 fix, the red-proof row `partial-unsubscribes` names `src/exit/partialSell.ts`. Its replace text inserts `unsubscribeAntiRug(...)`, which that module does not import, so a run of the mutant would fail with a ReferenceError instead of the expected message. Grade: non-capital, test tooling. `--check-manifest` does not run mutants, and 27-10 runs no mutation checks (D-02). Logged in `deferred-items.md` for Phase 29 HYG-03, which owns those rows.
- No capital-safety issue, no D-13 finding, no forbidden edge, no cycle (`check:cycles` clean after every commit) and no census change.

## Checks run

- Every `src/` commit (move, R1, 22 splits): typecheck, check:vi-mock (654 calls, 0 violations), the census print with the site diff, check:cycles, and the exit test set (25 files/214 tests at the move, 26/217 from the arm test on). Also test/realpath/ordering plus antiRugArmUnbound (4 files, 17 tests). The judge ran after each commit.
- The R1 commit also ran the nine re-arm pins D-32 names (9 files, 62 tests).
- Once at the end, the tests that read exit source text. Unit: envExampleReadSync, envNumberScan, sourceTextGate, inclusionReconciliation, api/antiRug, realpathMockGate (6 files, 71 tests). Real-path: envMatrix, AUD-TX-026, preflightKeys, AUD-BUY-013, AUD-DB-026 (5 files, 152 tests). Also check:realpath-mocks (0 violations), format:check (clean), knip (clean, 839 files analyzed) and `--check-manifest` (17 pre-existing).
- Not run (D-02): the full suite and whole real-path families. The W2 gate runs those in 27-14.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- The exit domain is in place for 27-11 (anti-rug, ops, detection). The detector surface follows the same pattern (D-33).
- 27-29 (`fullSellLocked` break-up) and 27-30 (`executePartialSell` break-up) bring `fullSell.ts` and `partialSell.ts` under 400.
- Phase 29 HYG-03: the `partial-unsubscribes` row note in `deferred-items.md`.

## Self-Check: PASSED

- All 22 fragment files, the surface, `monitorArm.test.ts` and `deferred-items.md` exist. `src/exitEngine.ts` and `src/exit/index.ts` do not.
- All 28 commits (`55fa9e4` … `52d598b`) are ancestors of HEAD. `git rev-list --count 4a87a158..HEAD` = 28.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
