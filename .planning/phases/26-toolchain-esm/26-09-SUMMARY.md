---
phase: 26-toolchain-esm
plan: 09
subsystem: infra
tags: [esm, type-stripping, ts-node-removal, typescript-7, typescript-6-alias, tsconfig, docs]

requires:
  - phase: 26-toolchain-esm
    provides: "the W1 gate and the Vitest count diff, committed before type: module (26-08); .ts specifiers and strippable syntax (26-07); inert scripts and the floor import (26-02, 26-03)"
provides:
  - "The root package is ES modules on plain Node: npm start is node src/main.ts, and ts-node is gone from package.json and the lockfile"
  - "One nodenext tsconfig over src, test and scripts, with one paths entry for ethers (D-16)"
  - "typescript is the TypeScript 6 alias; typescript7 is the compiler npm run typecheck calls by path"
  - "Every script, audit tool and orchestrator helper runs as node <file>"
  - "The documents and STATE name npm start, with a Node 26 path step per shell"
affects: [26-10, 26-11, 26-12, 26-13, 26-14, 26-15, 26-16]

actuals:
  tokens: 78236
  tasks: 3
  commits: 3
plan_head_before: f23bf9b5b9b27b111ea47e5459eff645b6b815a8
plan_head_after: dde6fce66fea40fffc121a822b960e3ff665cb33

tech-stack:
  added: ["typescript7 (typescript 7.0.2)", "typescript as @typescript/typescript6 6.0.2", "@types/node 26.6.12", "eslint 10.17.0", "typescript-eslint 8.76.0"]
  patterns:
    - "A module names itself with import.meta.filename, import.meta.dirname and import.meta.main"
    - "A guard that asks which file started the process compares process.argv[1]; import.meta.main is only about its own module"
    - "A CommonJS package or file is loaded with createRequire(import.meta.filename)"
    - "The compiler is called by path, never as npx tsc"

key-files:
  created: []
  modified:
    - package.json
    - package-lock.json
    - tsconfig.json
    - src/main.ts
    - src/guards/directEntry.ts
    - scripts/check-signing-census.ts
    - scripts/check-recordings-compared.ts
    - scripts/db-upgrade.ts
    - scripts/deliberate-buy.ts
    - README.md
    - docs/DEVELOPMENT.md
    - docs/operations/going-live.md
    - .planning/STATE.md

key-decisions:
  - "The recordings self-test copies the serializer into its mirror as .mts and loads it there with import(); a resolve hook finds ethers in this repo, and the load fails if RECORDINGS_DIR is not inside the mirror"
  - "The signing census filters its root names to src/ and scripts/ in code, so its scope does not depend on what else tsconfig.json lists"
  - "cross-spawn's dev-only audit finding stays: its fix is a version D-18 does not list"

patterns-established:
  - "npm start -- <flags> is the same line in Git Bash and PowerShell; only the Node 26 path step differs"

requirements-completed: [TOOL-03, TOOL-04, TOOL-05, TOOL-07]

coverage:
  - id: D1
    description: "The bot's entry loads as an ES module under plain Node, and nothing but the floor, the env loader, the lock and main.ts loads before its refusal"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "the plan's Task 1 command (VITEST=true, empty temp folder): MAIN_VITEST_SET, exit 1; a load hook listed five src/ modules, no bot, config, db or logger"
        status: pass
    human_judgment: false
  - id: D2
    description: "ts-node is gone, the approved versions are installed, and no runtime package moved"
    requirement: TOOL-03
    verification:
      - kind: other
        ref: "npm ci exit 0; npm ls ts-node empty; npm audit --omit=dev 0; 162 non-dev lockfile entries, 0 differences"
        status: pass
    human_judgment: false
  - id: D3
    description: "One nodenext tsconfig; src and scripts have 0 errors on TypeScript 7 and 6"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "typescript7 and tsc6 by path on tsconfig.json: the same 3 errors, all in test/, left for 26-11; 1 more in dashboard/"
        status: unknown
    human_judgment: true
    rationale: "Zero errors is 26-11's deliverable; npm run typecheck still fails here by plan"
  - id: D4
    description: "Scripts, audit tools and orchestrator helpers run on plain node with the same results"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "census line unchanged (17 sites, floor 17); recordings self-test 19 of 19; check.ts --stage triage PASS; 11 audit tools started; 4 .cjs helpers print usage"
        status: pass
    human_judgment: false
  - id: D5
    description: "Every document, comment and STATE note names the new commands, one line each"
    requirement: TOOL-07
    verification:
      - kind: other
        ref: "the plan's Task 3 grep: 6 lines, all the contracts/ deploy command"
        status: pass
    human_judgment: false

duration: 14min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 09: Switch to ES Modules on Plain Node Summary

**The bot, its scripts and the audit tools are ES modules that Node 26 runs directly; ts-node is gone, TypeScript 7 checks the types, and every document names `npm start`**

## Performance

- **Duration:** 14 min
- **Started:** 2026-12-14T23:25Z
- **Completed:** 2026-12-14T23:39Z
- **Tasks:** 3
- **Files modified:** 144

`npm test` is red from here until 26-11, as planned. The suite was not run.

## The entry check

```
Refusing to start [MAIN_VITEST_SET]: VITEST is set in the environment or in .env. It switches the bot to a temporary test database and mutes Telegram alerts, so it must never be set on a real start. Remove it, then start again.
```

Exit 1, from an empty temporary folder. A load hook listed `main.ts`, `guards/nodeFloor.ts`, `env/loadLegacyLogOrder.ts`, `env/loadEnv.ts` and `utils/processLock.ts`, and nothing else from `src/`. `node src/bot.ts` from an empty folder prints its own refusal and exits 1.

`await import('./bot.ts')` is inside `startBot`, with no catch around it. `runMain` and `observeStart` are unchanged.

## Packages

| Package | Version |
|---|---|
| `typescript` (alias of `@typescript/typescript6`) | 6.0.2 (compiler 6.0.3) |
| `typescript7` (alias of `typescript`) | 7.0.2 |
| `@types/node` | 26.6.12 |
| `eslint` | 10.17.0 |
| `typescript-eslint` | 8.76.0 |
| `ts-node` | removed |

- `npm ci` exits 0 with no flag. `npm audit --omit=dev` reports 0.
- Runtime packages: 162 non-dev lockfile entries before and after, 0 differences. `dependencies` is unchanged.
- The full `npm audit` reports one critical, dev-only: `cross-spawn` 7.0.0 - 7.1.0. The research found it in the old lockfile too.

## The codemod

It works on parsed positions and checks that line endings and line counts stay the same. 772 files scanned, 123 changed, 178 replacements.

| Form | src | scripts | test | audit tools | vitest.config.ts | Total |
|---|---|---|---|---|---|---|
| `__dirname` | 2 | 24 | 69 | 9 | 1 | 105 |
| `__filename` | 12 | 12 | 5 | 1 | 0 | 30 |
| `require.main === module` | 2 | 32 | 1 | 8 | 0 | 43 |

`recover-sell-ladys.ts` was edited as text: its last line is `if (import.meta.main) runCli();`, read by eye. It was never run or loaded. A second throwaway script removed ts-node from 55 command lines in usage texts.

## Results

| Check | Result |
|---|---|
| Signing census | `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17`, the same line as before the switch, with 92 src and 36 script files |
| Recordings self-test | 19 of 19 cases |
| `check.ts --stage triage` | PASS, also after the commit |
| `fixedBug` / `knownBug` calls | 472 before and after (457 and 15), 0 differences |
| Suppressions and casts in src, scripts, test and the audit tools | unchanged: 19, 194 and 540 |
| Type errors, TypeScript 7 and 6 | the same 3 on both, all in `test/`; `src/` and `scripts/` 0 |
| Type errors, dashboard (TypeScript 7) | 1 (`index.css` side-effect import) |
| Named package imports | 330 checked against the loaded packages, none missing |
| Cycles, `vi.mock` paths, real-path mocks, commits, format, census floor history | pass |
| knip | fails on one item, see below |

### The three tools no suite covers

Each self-test was read first. All three write only under the OS temp folder. `forensic-db` refuses the repository as a source before it opens a file, and `nac01` uses the real `.env` path only in a text comparison.

| Tool | Self-test |
|---|---|
| `forensic-db.ts` | 31 checks, OK |
| `nac01-exact-value-check.ts` | 10 of 10 |
| `check-real-db-migration.ts` | **24 of 25** |

The failing case starts `scripts/preflight.ts` through `spawnRailedChild`, which still puts the removed ts-node bin in front (`TS_RUNNER`). The child ends with "Cannot find module ...ts-node/dist/bin.js". 26-10 deletes that line. The case has to be run again then.

### Audit tools with --help

Seven print their usage. `signing-census`, `test-identity` and `fixture-check` have no `--help` and refuse it. `seal-verify` ran its default check and reported `SEAL INVALID` for the Phase 22 record. That comes from git history: the record was committed before the revision it now names. Nothing in this plan touched it, and STATE already says seals are invalid after Phase 25 by design.

## What still names ts-node

| Place | Why |
|---|---|
| README (2), `going-live.md` (2), `src/preflight.ts` (2) | The contracts deploy command, each with the note that deploys wait for Phase 30 (D-14) |
| `test/rails/spawnRailedChild.ts`, `duplicateLoadProbe.cjs`, `childRails.test.ts` | 26-10 |
| `vitest.config.ts` line 43 | A comment on the ethers alias that 26-10 deletes |
| Comments in about 22 files under `test/` | 26-11 removes them |
| `.github/workflows/test.yml` | 26-15 |
| `contracts/` | Its own package, Phase 30 |

## Task Commits

1. **Task 1 (tracer): the bot's entry starts as an ES module under plain node** - `9137b77c` (refactor)
2. **Task 2: scripts, audit tools and orchestrator helpers on plain node** - `fe41ba1b` (refactor)
3. **Task 3: the start command everywhere it is written down** - `dde6fce6` (docs)

The four orchestrator helpers were renamed from `.js` to `.cjs` in `fe41ba1b`; git shows that as four deletions.

## Decisions Made

- The recordings self-test's copy of the serializer is named `.mts`, so a `package.json` above the temp folder cannot change how Node reads it. Each load has its own query string, because Node never evaluates one module URL twice.
- The refusal texts read "start the bot via src/main.ts (npm start)".

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The real-path mock gate names the new alias text**
- **Found during:** Task 1
- **Issue:** The gate compares the alias in `vitest.config.ts` by its text, which held `__dirname`.
- **Fix:** The constant and its comment say `import.meta.dirname`. 26-10 removes the alias and this rule.
- **Committed in:** `9137b77c`

**2. [Rule 1 - Bug] Two rows of the red-proof runner**
- **Found during:** Task 2
- **Issue:** One row finds `if (require.main === module) {` in `src/bot.ts`. Another needs a child that fails to compile on a type error, which Node's type stripping accepts.
- **Fix:** The first finds the new line. The second uses an enum, which Node refuses to load.
- **Verification:** The find text matches, and Node refuses an enum with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`. The overlay was shown to reach an ES module child in a temp folder. The runner was not run (no mutation checks).
- **Committed in:** `fe41ba1b`

**3. [Rule 2 - Missing] timing-report.cjs had no usage line**
- **Found during:** Task 2
- **Issue:** The plan asks every helper to print one when run without arguments. It crashed instead.
- **Committed in:** `fe41ba1b`

**4. [Rule 1 - Stale facts] A few lines the plan does not name**
- Two audit texts and one comment said "TypeScript 5.8.3"; the census texts now print the version in use.
- Six multi-line commands in `going-live.md`, `anti-rug-rollout.md` and the capture README are one line each.
- README's test file counts (29, 13, 1, total 43) are gone; they were far out of date.
- STATE no longer says the contracts deployer imports the root logger.
- **Committed in:** `fe41ba1b`, `dde6fce6`

**Total deviations:** 4 (1 blocking, 2 bug or stale, 1 missing).
**Impact on plan:** None on scope.

## Issues Encountered

- `npm install` and `npm ci` warn that four packages have install scripts npm has not been told to allow. `better-sqlite3` loads and works after `npm ci`.
- The final `require(` grep also lists `scripts/in-memory-mutant-overlay.cjs`, which is a CommonJS file. Every other hit is a comment, a string or text run with `node -e`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

**For 26-10**
- Every TypeScript test child fails until `TS_RUNNER` goes. After that, run `node scripts/check-real-db-migration.ts --self-test` again; it must be 25 of 25.
- knip fails on `duplicateLoadProbe.cjs` line 55 (`ts-node/register/transpile-only`). Replacing the probe clears it. Remove its row in `.planning/audit/ledger/TESTI.json` in the same commit.
- `mainEntry.test.ts` (5) still looks for `require.main === module` in `src/bot.ts`. If its title changes, change `ENTRY_TEST_5` in `scripts/red-proof-conversions.ts` too.
- `realpathMockGate.test.ts` line 151 writes a config with `__dirname`, and the gate now expects `import.meta.dirname`.
- `deliberate-buy.ts` starts `node src/main.ts ...`, with no runner in front, for the launcher seam.
- Still CommonJS forms in fixtures: `require.cache` in five files, `require.resolve` in `buyKillChild.ts`, `deliberateLauncherEntry.ts` and `loadEnvProbe.ts`.

**For 26-11**
- The four type errors: `test/fixtures/viMockGate/valid.fixture.ts` line 12, `twoStageSigint.test.ts` lines 169 and 170, and `dashboard/src/main.tsx` line 3.
- The recordings self-test is done here; its test file only has to run. The census self-test still needs `syncBuiltinESMExports()`.
- knip suggests removing `src/main.ts` from the `entry` list in `knip.json`, because it now reads that from `npm start`.
- These scripts changed how they start a child and were not run for real: `db-upgrade`, `check-knownbug-flips`, `revert-proof`, `deliberate-buy` (its usage text was).

**For 26-13**
- The documents still tell the operator to stop the bot with Ctrl+C in five places (`going-live.md` twice, `anti-rug-rollout.md` three times). STATE says force-kill until the proof passes.

No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
