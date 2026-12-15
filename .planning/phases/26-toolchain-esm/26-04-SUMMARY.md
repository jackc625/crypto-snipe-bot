---
phase: 26-toolchain-esm
plan: 04
subsystem: testing
tags: [rails, spawnRailedChild, ts-node, child-process, dynamic-import, esm-prep]

requires:
  - phase: 26-toolchain-esm
    provides: "runCli() exports and inert scripts (26-02); the static closeDb import and the bot's Node floor (26-03)"
  - phase: 22-safety-rails-audit
    provides: "test/rails/spawnRailedChild.ts, the only sanctioned spawner, and its limits"
provides:
  - "Every TypeScript test child is started as node <file>.ts; TS_RUNNER in spawnRailedChild.ts is the one line that adds ts-node"
  - "spawnRailedChild refuses npx and every flag that loads code: -r, --require, --import, --loader, --experimental-loader and the config-file flags"
  - "Child fixtures and probes with literal paths load src/ and scripts/ with await import() inside a function; a load that fails ends non-zero"
affects: [26-08, 26-09, 26-10, 26-11, 26-12]

actuals:
  tokens: 42024
  tasks: 2
  commits: 3
plan_head_before: a5562e854209ac49442f73cf6f24b5556cdb88b1
plan_head_after: 356a115f502e0edd5c136f61c081da55529f478a

tech-stack:
  added: []
  patterns:
    - "A test starts a TypeScript child with spawnRailedChild(process.execPath, [<file>.ts, ...args])"
    - "A child fixture loads the code under test inside async run(), started by void run().catch(print, exit 1); never a top-level await"
    - "A test that accepts exit 0 or 1 from a child also checks a line the child printed"

key-files:
  created:
    - test/rails/probes/moduleScopeDb.ts
    - test/unit/rails/fixtures/ledgerRunChild.ts
    - test/integration/fixtures/resolveDbPathChild.ts
    - test/realpath/triage/fixtures/dbPathAnchorChild.ts
  modified:
    - test/rails/spawnRailedChild.ts
    - test/unit/rails/childRails.test.ts
    - scripts/check-real-db-migration.ts
    - test/integration/fixtures/dbGuardChild.ts
    - test/realpath/triage/AUD-DB-007.test.ts

key-decisions:
  - "spawnRailedChild also refuses the underscore spelling of the loader flag and the config-file flags, because Node 26.15.0 accepts both and each can load code beside the rails"
  - "moduleScopeDb.ts loads better-sqlite3 with import(), the way src/utils/db does, so its liveness check covers the route the live open would take"
  - "check-real-db-migration.ts starts its preflight child as node scripts/preflight.ts, so no caller outside test/ names the runner either"

patterns-established:
  - "The runner of a .ts child is known only to test/rails/spawnRailedChild.ts (TS_RUNNER)"

requirements-completed: [TOOL-05]

coverage:
  - id: D1
    description: "Every test child written in TypeScript starts as node <file>.ts, and only the spawner adds ts-node"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "git grep for TS_NODE, ts-node and npx under test/, comments left out"
        status: pass
      - kind: integration
        ref: "every test file that starts a child (72 files, 516 tests passed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The spawner refuses npx and every code-loading flag from any caller; the rails preload is still applied last"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "test/unit/rails/childRails.test.ts, the spawn limits cases (in the Task 1 run: 20 files, 171 tests passed)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Child fixtures and probes load src/ and scripts/ with import() inside a function, and none passes when it ran nothing"
    requirement: TOOL-05
    verification:
      - kind: integration
        ref: "the 72-file run, then the 6 files changed after it started (58 tests passed)"
        status: pass
      - kind: other
        ref: "git grep for a require of a src/, scripts/ or local module and for a top-level await in the fixture and probe folders: none with a literal path"
        status: pass
    human_judgment: false

duration: 15min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 04: Test Children Start as node file.ts Summary

**Every TypeScript test child now starts as `node <file>.ts`, with ts-node added by one line in the railed spawner, which refuses npx and every flag that could load code beside the rails**

## Performance

- **Duration:** 15 min
- **Started:** 2026-12-14T21:50Z
- **Completed:** 2026-12-14T22:05Z
- **Tasks:** 2
- **Files modified:** 102

## Accomplishments

- `TS_RUNNER` in `test/rails/spawnRailedChild.ts` holds the ts-node bin and `--transpile-only`. It is put in front of a first argument that ends in `.ts`. 26-10 deletes it.
- The spawner is stricter. It refuses `-r`, `--require`, `--import`, `--loader`, `--experimental-loader`, the config-file flags and `npx`. Every other limit is unchanged, and NODE_OPTIONS is still applied last.
- The `node -e` children that registered ts-node are three small fixture files, and `moduleScopeDb.cjs` is `moduleScopeDb.ts`.
- 17 existing child fixtures and probes were converted: they load `src/`, `scripts/` or `core.cjs` with `import()` or `createRequire`.

Test results, all on Node 26.15.0:

| Run | Files | Tests | Failed | Skipped |
|---|---|---|---|---|
| Task 1 | 20 | 171 | 0 | 0 |
| Task 2, every file that starts a child | 72 | 516 | 0 | 0 |
| The files changed after that run started, and the spawn-site gate | 6 | 58 | 0 | 0 |
| `check-real-db-migration.ts --self-test` | - | 25 of 25 cases | 0 | - |

The 72 files are the number the plan expected.

### What still names ts-node under test/

| Place | Why |
|---|---|
| `test/rails/spawnRailedChild.ts` (`TS_RUNNER`) | The one line 26-10 deletes |
| `test/rails/probes/duplicateLoadProbe.cjs` line 55 | Computed paths; the plan leaves it for 26-10 |
| `test/unit/rails/childRails.test.ts` | Three refusal cases that pass ts-node or npx to the limit check |
| `test/fork/fixtures/realLaunches/README.md` line 241 | An operator command in a document |
| Comments in about 20 files | Most describe the child's start-up cost, which is true until 26-10 |

### Would a converted test pass on an empty child?

Four cases would have: `preflightCli.test.ts` Tests 1 and 4, `dotenvSrcSkip.test.ts` (d), and the preflight part of the AC-23d case in `processLock.test.ts`. They accepted exit 0 or 1 and looked at nothing the child printed. Failing with exit 1 on a bad load doesn't help there, because they accept 1. Each now also requires a printed `PASS` or `FAIL` check line. No assertion was removed or loosened. In the other converted tests I read, the test needs a line, a file or a database change that only a child that ran can produce.

## Task Commits

1. **Task 1 (tracer): the spawner adds ts-node; every caller passes the .ts file** - `9e52e42e` (refactor)
2. **Task 2: children that load src/ become .ts files with import()** - `de5b754b` (refactor), `356a115f` (test, the four added report checks)

## Files Created/Modified

- `test/rails/spawnRailedChild.ts` - `TS_RUNNER`, the flag refusal, no npx and no shell
- `test/unit/rails/childRails.test.ts` - eight new or changed refusal cases
- `test/rails/probes/moduleScopeDb.ts` - replaces the .cjs probe
- `test/unit/rails/fixtures/ledgerRunChild.ts`, `test/integration/fixtures/resolveDbPathChild.ts`, `test/realpath/triage/fixtures/dbPathAnchorChild.ts` - replace the `node -e` scripts
- `scripts/check-real-db-migration.ts` - its preflight child
- 53 test files - the call form
- 17 existing fixtures and probes - `import()` and `createRequire`

## Decisions Made

- Node 26.15.0 reads `--experimental_loader` as `--experimental-loader`, and a config file can name a module to import. Both were tried on this machine, and both load code beside the rails, so both are refused.
- The liveness check in `moduleScopeDb.ts` loads better-sqlite3 with `import()`, as `src/utils/db` does. It keeps testing the right route once both are ES modules.
- A fixture that already had `main().catch(...)` with its own setup-error line and exit code keeps it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The forkLedgerProject child was converted in Task 1**
- **Found during:** Task 1
- **Issue:** It passed `-r ts-node/register/transpile-only` with `-e`. The new refusal covers that, and Task 1's own test run includes the file.
- **Fix:** Its fixture, planned for Task 2, was written in Task 1. It is in `test/unit/rails/fixtures/`, beside the test's other fixture, which the plan's file list does not name.
- **Committed in:** `9e52e42e`

**2. [Rule 2 - Missing critical] Two more ways to load code are refused**
- **Found during:** Task 1
- **Issue:** T-26-05 asks for every loader flag to be refused. The underscore spelling and the config-file flags were accepted.
- **Fix:** One pattern covers them, with two test cases.
- **Committed in:** `9e52e42e`

**3. [Rule 3 - Blocking] The call in scripts/check-real-db-migration.ts was converted**
- **Found during:** Task 1
- **Issue:** The stricter spawner still accepts the old call, but the call would break when 26-10 removes ts-node.
- **Fix:** It uses the new form. The self-test, which runs that child, passed 25 of 25. No other caller outside `test/` starts a TypeScript child through the spawner.
- **Committed in:** `9e52e42e`

**4. [Rule 2 - Missing critical] Four cases check the printed report**
- **Found during:** Task 2
- **Issue and fix:** See "Would a converted test pass on an empty child?" above.
- **Committed in:** `356a115f`, its own commit (D-12)

---

**Total deviations:** 4 auto-fixed (2 blocking, 2 missing critical)
**Impact on plan:** None on scope. All of them tighten the harness or move work between the two tasks.

## Issues Encountered

- `export {}` was added to two new fixtures a few seconds after the 72-file run had started. Their two test files ran again afterwards and passed.
- The tracer check was not repeated after its commit. The 72-file run covers it.
- A throwaway type check of the changed files found no error in the new or rewritten fixtures. Eight errors remain in lines this plan did not write, in `buyKillChild.ts`, `globalRejectionChild.ts`, `world.ts`, `AUD-EXIT-001-sell-path.ts`, `mudraHeldAnswer.ts` and `preflightDbChild.ts`. They belong to the tsconfig plan.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Scripts are type-checked less until the single tsconfig lands.** The self-test and CLI children used to start through a type-checking `npx ts-node`. They are transpile-only now. `npm run check:*` still type-checks the scripts it runs.
- **For 26-10:** delete `TS_RUNNER` and its use in `buildPlan`. Left for then, as planned: `duplicateLoadProbe.cjs`, `loadedModulesProbe.ts` and `loadEnvProbe.ts`.
- **Also for the ESM switch:**
  - `dbUpgradeChild.ts`, `preflightDbChild.ts` and `preflightLoadedChild.ts` report the loaded modules from `require.cache`. ES modules are not in it, so they need another source.
  - `AUD-SCRIPTS-020-midbackup.ts` replaces `fs.writeSync` on the object from `require('fs')`. An ES module's `import * as fs` sees the change only after `syncBuiltinESMExports()`.
  - `deliberateLauncherEntry.ts` and `buyKillChild.ts` use `require.resolve`.
  - `createRequire(__filename)` and `__dirname` in the probes and fixtures become `import.meta` forms.
- The comment in `spawnSites.test.ts` about computed requires is unchanged, because those three probes are.
- The full suite was not run here. It belongs to the W1 gate, 26-08.
- No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
