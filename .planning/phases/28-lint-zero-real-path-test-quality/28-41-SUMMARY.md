---
phase: 28-lint-zero-real-path-test-quality
plan: 41
subsystem: test/integration, test/rails, test/helpers, register tools
status: complete
tags: [lint, noUncheckedIndexedAccess, stand-in-casts, must, fake-ban-gate, promise-sites]
requires: [28-40]
provides:
  - test/integration, test/rails (TypeScript and CommonJS), test/helpers and test/fixtures report no ESLint problem except no-unnecessary-condition
  - the root program reports zero errors under --noUncheckedIndexedAccess (ready for the 28-42 flip)
  - the fake-ban gate PENDING map is empty
  - .planning/audit/tools/lib.ts index-clean, every register verdict unchanged
  - all 75 rows of 28-PROMISE-SITES.md marked fixed with a commit
affects: [28-42, 28-43, 28-45]
tech-stack:
  added: []
  patterns:
    - "byLength(xs) in test/helpers/must.ts: a list typed as none, one or more, so `xs.length === 1 && xs[0]` reads no unchecked index and nothing throws"
    - "argv read with .at(), so a probe's types are the same with and without the index flag"
key-files:
  created: []
  modified:
    - test/integration/** (dbGuards, dbInit, dbUpgrade, dbUpgradeNodeFloor, importSideEffects, mainStartup, honeypotDeploy.eth, honeypotDispatch, honeypotUnknownFailsClosed, processLock, rails/*, fixtures/*)
    - test/rails/** (initSetup, ledgerRun, spawnRailedChild, probes/*, and the seven .cjs files)
    - test/helpers/botModules.ts, recordLoads.ts, sourceGraph.ts, strategyChain.ts, must.ts
    - test/realpath/triage/AUD-ANTIRUG-001, AUD-ANTIRUG-005, AUD-BUY-030, AUD-BUY-057 test files
    - .planning/audit/tools/lib.ts
    - scripts/check-realpath-mocks.ts (PENDING entries removed only)
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PROMISE-SITES.md
key-decisions:
  - "botModules keeps its live getter view and load order, but each module is now imported by a literal import(); the view is typed as the intersection of the namespaces and checked against BotModules, replacing the `view as BotModules` cast"
  - "The two honeypot integration files take the real eth chain context on a loopback JSON-RPC node (as 28-40 did for honeypotTaxThreshold), replacing hand-built contexts cast to any"
  - "Proof lines keep their text: two are typed by length outside the proof, one through a local non-empty opEntries, and AUD-BUY-030's computed index gets @ts-ignore with its reason, since @ts-expect-error would be unused until the 28-42 flip"
  - "Rail code stays byte-identical where a fix would touch its logic: core.cjs's process.env deletes and the importProbe reads of wrapped net methods get reasoned disables instead of rewrites"
requirements-completed: [QUAL-01, QUAL-07, TEST-06, QUAL-02]
metrics:
  duration: "about 40 min"
  completed: 2026-12-22
actuals:
  tokens: 37336
  tasks: 3
  commits: 4
plan_head_before: f03727e4eb5551bb8f605ff1bae4b80175169dae
plan_head_after: 012432cc8d469aa750405dcd480943a8de65f011
---

# Phase 28 Plan 41: test/integration, rails, helpers and register lib clean-up Summary

Pass 1 for test/ is finished, and the root program now has zero `--noUncheckedIndexedAccess` errors, so 28-42 can turn the flag on in a commit that changes nothing else. test/integration, test/rails, test/helpers and test/fixtures report no ESLint problem except no-unnecessary-condition. The fake-ban PENDING map is empty, and every promise site has a fixing commit.

## Results

- ESLint, with the condition rule off, over the plan's folders and the four triage files: 153 problems at the start, 0 now.
- Flagged tsc over the root program: 50 errors at the start, 0 now. This includes the four triage proof lines.
- `.planning/audit/tools/lib.ts`: 19 index errors at the start, 0 now. It is not part of the root program today. It was checked through a temporary tsconfig that includes `.planning/audit/tools/*.ts`, which was deleted afterwards.
- PENDING: 3 entries at the start, 0 now.
- Stand-in casts: the 3 the gate listed were removed. 6 more hand-built contexts cast to `any` in the honeypot files were removed too. The gate does not list `any` casts, but lint required the fix.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | 50d75536 | test/integration, including fixtures and rails: lint-clean and index-clean. honeypotDispatch and honeypotUnknownFailsClosed now run on a loopback node with the real eth context. notifierRefusalIntegration uses the real eth context. startupFailureChild's cast was dropped. 2 PENDING entries removed. |
| 2 | eb513977 | test/helpers and test/rails: lint-clean and index-clean. botModules is typed without a cast. The last PENDING entry was removed, so the map is empty. |
| extra | abab63d5 | The four triage proof lines are index-clean and their proof text is unchanged. byLength was added to must.ts. |
| 3 | 012432cc | lib.ts is index-clean. All 75 promise-site rows are marked fixed. |

## How each proof line was fixed

The `check.ts --stage phase24 --through-wave D` run gave PASS, so the printer-output hashes are unchanged.

- **AUD-ANTIRUG-001:161** (`subs[0].connection`): `subs = byLength(covering(...))`. The type is `[] | [S] | [S, S, ...S[]]`, so the proof's own `subs.length === 1` narrows it. Nothing is thrown for any length, so the proof's RED run on reverted code still fails on its labelled assertion.
- **AUD-ANTIRUG-005:103** (`dispatches[0].rugEventId`): `dispatches = byLength(...)`, the same way. On reverted code `dispatches` can be empty. A non-empty tuple with a throwing check would have turned that RED into a setup failure, so it was not used.
- **AUD-BUY-057:55** (`opEntries(...)[0].attempts`): a local `opEntries` returns a non-empty tuple and throws naming the missing log line when the list is empty. The fixture's function is imported as `logEntries`, and the wait before the proof uses it. The wait already requires exactly one line, so the throw cannot be reached.
- **AUD-BUY-030:311** (`sells[sells.length - 1].tx.nonce`): no type can make a computed index safe. The line before it, inside the value, has `// @ts-ignore TS2532: proof text is fixed (PROTOCOL.md section 10); ...`, under a reasoned `ban-ts-comment` disable. The orchestrator asked for `@ts-expect-error`, but that would fail `npm run typecheck` today as an unused directive, because the error only exists once the flag is on. 28-42 can swap it for `@ts-expect-error` in the flip commit if wanted.

## Deviations from Plan

1. **[Rule 3 - Blocking] `@ts-ignore` instead of `@ts-expect-error` on AUD-BUY-030.** The reason is above. It is a test file outside src/, and the suppression names its rule and reason (28-EXECUTION-RULES.md section 6).
2. **lib.ts is not in the root program.** No test or script imports it today; only `fixed-bug-scan.ts` from `.planning/` is reached. The plan's premise that test imports reach it is out of date. It was made index-clean as the plan asks, and `check.ts --self-test` (PASS 153/153) and `--stage triage` (PASS) show every verdict is the same. The other `.planning/audit/tools` files still have 96 errors under the flag: check.ts 26, seal-verify 36, signing-census 24, d120 4, set-ruling 3, test-identity 2, assign-cards 1. They are outside this plan and outside the root program, so the 28-42 flip does not depend on them.
3. **botModules rewrite (the cast-only PENDING entry).** The composition list moved from a computed `import(specifier)` loop to literal `import()` calls, evaluated in the same order. test/unit/rails/spawnSites.test.ts still lists botModules.ts in COMPUTED_IMPORT_FILES. That entry is now unused but harmless, because spawnSites only checks that each listed file is scanned. It was left alone so no rails test changes what it allows. The view is still typed through one generic cast (`view as Merged<T>`, a type declared in the test file). The difference is that TypeScript now checks the module list against `BotModules`, so the list and the type cannot drift apart. Reported to the orchestrator.
4. **CommonJS rail files:** the 7 .cjs files (core, preload, setup, setup-fork, selfcheck, probes/childProbe, probes/ledgerPidReuseProbe) each have one `/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS rail file loads its modules with require() */`. This follows the per-line disables 28-38 used in launcherForwardSeam.cjs. core.cjs keeps its two `delete process.env[k]` lines under reasoned no-dynamic-delete disables. Other reasoned disables: unbound-method x3 in importProbe (marker read and Reflect.apply callbacks), no-base-to-string x2 in ledgerRun (host fields), no-deprecated x1 in sourceGraph (Node10 resolution is what resolveSpecifier relies on).
5. **No-flag versus flag typing:** ESLint runs without the flag today, so `String(argv[2])` reads as unnecessary to it but is needed under the flag. Those reads use `.at()`, which has the same type in both modes.
6. **Tracer gate:** Task 1's checks ran once, after its last edit, and passed. The plan's verify runs all of test/integration. The run covered the 14 integration files that changed or use a changed fixture, plus the realpath and unit users of the changed fixtures. The other 5 integration files did not change.

No src/ change. Nothing a rail refuses or allows changed. No gate script changed beyond removing PENDING entries. No new test case, and no new register finding.

## Checks run (each once)

- Task 1: 14 integration files 89/89 passed; realpath AUD-TESTI-039, antiRugBounded, watchdog and AUD-SCRIPTS-020 10/10 passed; unit spawnSites and mainEntry 13/13 passed.
- Task 2: unit test/unit/rails, helpers.smoke, mainEntry and sourceTextGate 177/177 passed; realpath gasMultiplier, AUD-DB-015 and AUD-BUY-007 9/9 passed.
- Proof lines: the 4 triage files 10/10 passed, and `check.ts --stage phase24 --through-wave D` gave PASS.
- Task 3: `check.ts --self-test` PASS 153/153; `--stage triage` PASS.
- Ran after the last commit: `npm run typecheck` (exit 0), `npm run check:realpath-mocks` (0 violations, 0 PENDING, 0 stale), and the flagged root tsc (0 errors).
- ESLint, with the condition rule off, over test/integration, test/helpers, test/fixtures, test/rails, the 4 triage files and scripts/check-realpath-mocks.ts: 0 problems.
- One-time check: ESLint over the 38 promise-site files that still exist found no no-floating-promises or no-misused-promises problem.

## Known Stubs

None.

## Self-Check: PASSED

- Commits 50d75536, eb513977, abab63d5 and 012432cc are ancestors of HEAD.
- scripts/check-realpath-mocks.ts PENDING is `Object.freeze({})`.
- 28-PROMISE-SITES.md has 75 rows that end in `fixed <sha>`.
