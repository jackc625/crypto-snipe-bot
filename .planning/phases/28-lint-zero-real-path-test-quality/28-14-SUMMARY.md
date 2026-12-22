---
phase: 28-lint-zero-real-path-test-quality
plan: 14
subsystem: testing
tags: [fake-ban-gate, vitest, typescript-compiler-api, ci, TEST-06, D-10]
status: complete

requires:
  - phase: 28-lint-zero-real-path-test-quality
    provides: "28-13 W1 wave gate passed; the CHAR-01 real-path mock gate (scripts/check-realpath-mocks.ts)"
provides:
  - "One fake-ban gate over test/unit, test/integration, test/realpath and test/fork plus everything they and the four projects' setupFiles reach (npm run check:realpath-mocks, blocking CI step 'Fake-ban gate (TEST-06, CHAR-01)')"
  - "D-10 stand-in cast rule through one ts.createProgram over tsconfig.json"
  - "PENDING map (132 entries: 81 fake, 51 cast-only) that fails on a clean or missing entry"
  - "test/helpers/must.ts: must(value, what)"
  - "28-FAKES-LIST.md: the AC-23 list (81 to rewrite, 2 not a fake, 51 cast-only with owning plans)"
affects: [28-15, 28-16, 28-17, 28-18, 28-19, 28-20, 28-21, 28-22, 28-23, 28-24, 28-25, 28-26, 28-27, 28-28, 28-29, 28-30, 28-37, 28-38, 28-39, 28-40, 28-41, 28-54]

actuals:
  tokens: 24000
  tasks: 3
  commits: 4
plan_head_before: 521b85a43f16e4cf8065b30b6db3fb38e8532e6e
plan_head_after: 93203f4e

tech-stack:
  added: []
  patterns:
    - "A shrinking allow-list in a gate: entries fail when their file is clean or gone"
    - "Type-checker cast rule: target type read with getTypeFromTypeNode, operand traced through variables and test-side helper returns"

key-files:
  created:
    - test/helpers/must.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
  modified:
    - scripts/check-realpath-mocks.ts
    - test/unit/realpathMockGate.test.ts
    - .github/workflows/test.yml
    - docs/DEVELOPMENT.md

key-decisions:
  - "Spies outside the real-path tree may target any module on the AC-02 list and src/infra/botLog.ts (a module holding only a logger child); a spy on any other src/, ethers or @flashbots/* code fails"
  - "The cast rule also follows calls to test-side functions that return a hand-built value (e.g. provider({...}) as never), not only literals and variables"
  - "The cast rule judges files under test/ only; a script a test imports (scripts/revert-proof.ts) is code under test"

duration: 15min
completed: 2026-12-22
---

# Phase 28 Plan 14: The fake-ban gate Summary

`check:realpath-mocks` is now the one fake-ban gate. It covers all four suites and the files they load, and judges each mock by the file it resolves to. It also refuses hand-built stand-ins cast to `src/`, ethers or Flashbots types, or to `never`. Files still to convert wait in a PENDING map that can only shrink. The CI step blocks as of this plan.

## Performance

- Duration: about 15 min (02:53 to 03:08 UTC, 2026-12-22)
- Tasks: 3 of 3
- Files: 6 (2 created, 4 modified)

## Accomplishments

- **Scope (AC-21).** The gate scans the roots test/unit, test/integration, test/realpath and test/fork, plus every file reached from them, from each of the four projects' `setupFiles` (including the fork project's `setup-fork.cjs`) and from the companion config. Today that is 713 files, 549 of them test files. A suite folder with no source file, or no test file anywhere, exits 2. `typeof vi.fn` and other type queries no longer count as `vi` escapes.
- **Spy rule.** Outside the real-path tree, `vi.spyOn` resolves the spied object back to its import, `require()` or `import()`. It goes through property access, calls, `new` and local initialisers. The spy fails when that source is in `src/`, ethers or `@flashbots/*`. Files that real-path tests reach (464 files) keep the stricter rule that allows only `process.exit`.
- **Cast rule (D-10).** 545 stand-in casts are flagged across 103 files, out of 3,873 type assertions checked in 675 TypeScript files under test/. The full run takes about 7 s.
- **PENDING map.** It has 132 entries. The 81 Table B files carry `fake: <modules>`, and 52 of them also carry `; cast: N`. The other 51 files are cast-only and carry `cast: N`. An entry whose file is clean or gone is reported as `stale-pending` and fails the gate.
- **CI and docs.** The CI step is renamed `Fake-ban gate (TEST-06, CHAR-01)`. Its comment names the four suites, the resolved-path rule, the cast rule and the PENDING rule. The CI line in DEVELOPMENT.md is updated.
- **`must()` and the AC-23 list.** `test/helpers/must.ts` returns the value, or throws an Error naming what was missing. 28-FAKES-LIST.md has one row per Table B file, listing cases, banned modules, findings, D-07 destination, owning plan (28-15 to 28-30) and the outcome "pending". It lists the 2 gate self-tests as "not a fake", and has a cast-only section with owning plans 28-30 and 28-37 to 28-41.

## Flagged stand-in casts by suite (Task 2)

| Suite (folder) | as never | to a src/ethers/Flashbots type | Total |
|---|---:|---:|---:|
| test/unit | 117 | 301 | 418 |
| test/integration | 2 | 65 | 67 |
| test/realpath | 35 | 5 | 40 |
| test/fork | 0 | 16 | 16 |
| test/fixtures | 0 | 3 | 3 |
| test/helpers | 0 | 1 | 1 |
| **Total** | 154 | 391 | 545 |

RESEARCH estimated about 180 + 210, roughly 390. The difference has two causes:

- **More typed casts.** The rule here follows test-side helper returns (see deviation 2). For example, `buildCtx() as unknown as Parameters<typeof fn>[0]` is counted; the plan's operand list alone gives 251.
- **Fewer `as never`.** Many `as never` sites in test/ cast real objects, not hand-built ones. A one-time scan of the 49 `as never` sites the rule does not flag found:
  - 5 are `undefined`, `null` or other literals.
  - 26 are in files outside PENDING (25 under test/, plus `scripts/revert-proof.ts`). These are real objects (`startApiServer`, `sc.ctx`, database rows, logger children), the fake-chain transport hook `fetchHook` (`harness/chain.ts:296`, a function declaration and the sanctioned seam), loop values, or `let` variables assigned later.
  - One is left for review: `registry = new Map()` in `test/realpath/triage/fixtures/preflightRpcFailure.ts:111`. A `new` call is outside the rule's operand list.

## One-time demonstrations (AC-21, AC-38, D-10)

The scratch files were deleted after each run and none was committed.

1. **Another spelling of a banned path (AC-21 adjacency).** A scratch file at `test/unit/zzScratch2814.test.ts` was checked by the default four-suite run. It mocked `../../src/infra/db/index.ts`, `../../src/infra/../infra/db/index`, the absolute `C:/.../src/infra/db/index` and `../../src/infra/logger`. Result: three `forbidden-mock` lines, all reported as "resolves to src/infra/db/index.ts". The logger mock passed. Exit 1.
2. **Nothing to check (AC-21 empty, AC-38).** `node scripts/check-realpath-mocks.ts --root <empty folder>` printed "no source files under ...; the scan checked nothing" and exited 2. In the four-suite run, `scanSuites` throws (exit 2) on a missing or empty suite folder, or when there are zero test files.
3. **Casts (D-10).** A scratch file at `test/unit/zzScratch2814Cast.test.ts` contained:
   - `use({} as unknown as ChainContext)`: reported as `stand-in-cast`, "an object literal cast to ChainContext".
   - `use({} as never)`: reported as `stand-in-cast`, "an object literal cast to never".
   - `use(undefined)`: not reported.
   - `use(undefined as unknown as ChainContext)`: not reported.

   The run exited 1 with 2 violations.

## Task Commits

1. **Task 1 (tracer): the gate covers all four suites, with the PENDING map, blocking in CI.** `17f27458` chore(28-14): fake-ban gate covers all four suites (TEST-06)
2. **Task 2: the D-10 cast rule.** `ed0ea3d3` chore(28-14): fake-ban gate refuses stand-in casts (D-10)
3. **Task 3: `must()` and the AC-23 list.** `368e9ef2` test(28-14): must() helper; fake list for AC-23
4. **Fix to Task 1.** `93203f4e` ci(28-14): undo the Prettier reflow of test.yml and DEVELOPMENT.md

## Checks run (each once on the committed state)

- **Task 1:**
  - `npm run check:realpath-mocks`: exit 0. 0 violations, 500 in 81 PENDING files, 0 stale.
  - `--self-test`: 27/27 passed.
  - `realpathMockGate.test.ts`: 11/11 passed.
  - `npm run typecheck`: 0 errors.
  - ESLint on the changed files: 0 problems apart from `no-unnecessary-condition`.
- **Task 2:** the gate exits 0 (1,045 violations held in 132 PENDING files, 0 stale). `--self-test` 27/27, unit test 11/11, typecheck 0 errors, ESLint 0 problems (same exception).
- **Task 3:** typecheck 0 errors, and ESLint on `must.ts` shows 0 problems. The pending rows number 133 (at least 81 required), and "not a fake" appears 4 times (at least 2 required). With `--noUncheckedIndexedAccess`, `must.ts` has no error.
- **Tracer feedback gate (Task 1):** Task 1's `<verify>` ran end to end on the committed state just before the commit, and passed. Under CLAUDE.md there was no second run.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2] The spy allow set is the whole AC-02 list plus `src/infra/botLog.ts`**
- **Found during:** Task 1.
- **Issue:** `periodicChecks.test.ts` spies on `log` from `src/infra/botLog.ts`. That file holds only `logger.child({ module: 'bot' })`, and RESEARCH calls this spy allowed. A rule that allows only `logger.ts` reported it.
- **Fix:** I added `SPY_ALSO_ALLOWED` with that one module. Spies on the notifier and broadcaster (AC-02 allowed fakes) also pass. Other logger-child modules such as `exit/log.ts` and `anti-rug/detectorLog.ts` also hold alert functions, so a spy on them still fails.
- **Commit:** `17f27458`

**2. [Rule 2] The cast operand rule follows test-side helper calls**
- **Found during:** Task 2.
- **Issue:** Under the plan's operand list (literal, `vi.fn()`, or a variable initialised with one), `provider({...}) as never` in `test/unit/mevStrategies/gasPriceCeiling.test.ts` passed. That is a hand-built provider stand-in in a file outside PENDING, and so are `buildCtx() as unknown as Parameters<typeof fn>[0]` sites.
- **Fix:** A call to a function declared outside `src/` and `node_modules/` (local or imported) whose return value is hand-built now counts as hand-built. The flagged total went from 251 to 545.
- **Commit:** `ed0ea3d3`

**3. [Rule 1] I ran Prettier over test.yml and DEVELOPMENT.md**
- **Found during:** the diff review before this SUMMARY.
- **Issue:** No format glob covers these files, and Prettier re-indented the whole workflow (697 lines).
- **Fix:** I restored both files to their original layout and kept only the intended edits.
- **Commit:** `93203f4e`

### Scope decisions (recorded)

- **Cast rule scope.** It judges only files under test/. `scripts/revert-proof.ts` is reached through AUD-SCRIPTS-011, and its own self-test casts an object to `never`. It is a script under test, not a test stand-in.
- **`as any` step.** The operand strip removes an `as any` step as well as `as unknown`. There are 0 such sites today.
- **Lint clean-up in the gate script.** I fixed the existing problems in `check-realpath-mocks.ts` so the changed file is clean apart from `no-unnecessary-condition` (section 2): non-null assertions became locals, void-returning arrows were fixed, and an unneeded cast was removed. `checkVitestConfig` messages now name the project they check instead of always saying "realpath".
- **PENDING count.** After Task 1, PENDING held exactly the 81 Table B files (the same set as Table B). Task 2's cast rule then added 51 cast-only files, as the plan intends.

## Known items

- **Index-flag error.** `scripts/check-realpath-mocks.ts:671` raises one `--noUncheckedIndexedAccess` error in `importSpecifiers` (`node.arguments[0]`). The code predates this plan, and plan 28-43 owns cleaning scripts/.
- **Gaps an AST and type check cannot see.** A stand-in built by a helper in `src/`, or passed without any cast, is not caught. AC-22 leaves that to code review, as it says.

## Findings registered

None.

## Next Phase Readiness

Rewrite plans 28-15 to 28-30 remove their files' PENDING entries and update their 28-FAKES-LIST.md rows in the same commit. The cast-only entries go in 28-30 and 28-37 to 28-41, and 28-41 empties the map.

## Self-Check: PASSED

- FOUND: test/helpers/must.ts, .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md, scripts/check-realpath-mocks.ts
- FOUND commits: 17f27458, ed0ea3d3, 368e9ef2, 93203f4e
