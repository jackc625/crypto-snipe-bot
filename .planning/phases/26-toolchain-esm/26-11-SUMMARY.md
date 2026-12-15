---
phase: 26-toolchain-esm
plan: 11
subsystem: testing
tags: [esm, typescript-7, typescript-6, import-smoke, rails, signing-census, realpath-mock-gate]

requires:
  - phase: 26-toolchain-esm
    provides: "test children on plain node, ES module load records and the two-ethers real-path harness (26-10); the root package on ES modules (26-09); inert scripts behind import.meta.main (26-02, 26-09)"
provides:
  - "npm run typecheck at zero: TypeScript 7 on the root and the dashboard, TypeScript 6 on the root"
  - "The tests the ES module switch left red are green, with their causes recorded"
  - "npm run check:smoke: every entry point imported by real Node in its own railed child (36 entries)"
  - "check:realpath-mocks also reads the seeded-dashboard Vitest config"
affects: [26-12, 26-15, 26-16]

actuals:
  tokens: 9400
  tasks: 3
  commits: 5
plan_head_before: 993689fb854c923af820a0bc75e7d1d056168f52
plan_head_after: f702e46fe2243903b6dcf809ae8001b9edba858a

tech-stack:
  added: []
  patterns:
    - "A probe that must see every better-sqlite3 open wraps the native addon's Database class in require.cache (as the rails do); replacing the package's module.exports is invisible to an ES module importer once the package has been required"
    - "A probe prints its result line from 'beforeExit' and never calls process.exit, so an open handle shows as a timeout and a self-ending entry as a missing line"
    - "A recorder proves itself first (an in-memory open must be recorded) and reports an error otherwise"
    - "A test that patches the fs module object calls syncBuiltinESMExports() after patching and after restoring, so ES module namespace imports see it"

key-files:
  created:
    - scripts/import-smoke.ts
    - test/rails/probes/importProbe.ts
    - dashboard/src/vite-env.d.ts
  modified:
    - scripts/check-signing-census.ts
    - scripts/check-realpath-mocks.ts
    - scripts/lib/requireNodeFloor.ts
    - package.json
    - knip.json
    - test/unit/ethersV6ToolboxConfig.test.ts
    - test/unit/bot/twoStageSigint.test.ts
    - test/unit/rails/spawnSites.test.ts
    - test/unit/env/entryEnvFirst.test.ts
    - test/unit/realpathMockGate.test.ts
    - test/realpath/triage/fixtures/launcherForwardSeam.cjs
    - test/realpath/operator/vitest.seeded-dashboard.config.ts
    - test/fixtures/viMockGate/valid.fixture.ts

key-decisions:
  - "The smoke's database check wraps better-sqlite3's native Database class, not the package export: a first version that replaced module.exports recorded nothing, which src/bot.ts showing databases=0 gave away"
  - "The smoke reads its own rail ledger and fails on any entry other than a child start or a DB_PATH override"
  - "The real-path mock gate checks companion configs only when the config is the repository's vitest.config.ts, so run([]) and scanRealpathTree(REALPATH_ROOT, REALPATH_CONFIG) stay one scan"
  - "The seeded-dashboard config writes root: root instead of the shorthand, rather than loosening the gate's plain key: value reader"
  - "launcherForwardSeam.cjs names the ESM builds by literal relative path; the computed-require allowance 26-10 removed stays removed"

patterns-established:
  - "A new top-level script is classified in ENV_FREE_SCRIPTS or ENV_ENTRIES and listed in requireNodeFloor's TOOLS; it is a smoke entry automatically"

requirements-completed: [TOOL-03, TOOL-04, TOOL-05]

coverage:
  - id: D1
    description: "TypeScript 7 reports zero errors on the root and the dashboard, and TypeScript 6 on the root; tsconfig.json has no exclude"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "npm run typecheck (exit 0 after each commit of this plan)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every test the ES module switch left red is fixed at its cause, no assertion weakened"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "Task 2 command plus AUD-TESTI-040: 46 files, 303 tests passed"
        status: pass
      - kind: unit
        ref: "test/unit/rails/spawnSites.test.ts, test/unit/env/entryEnvFirst.test.ts, AUD-BUY-001, AUD-SCRIPTS-004: 4 files, 26 tests passed"
        status: pass
    human_judgment: false
  - id: D3
    description: "Real Node imports each of the 36 entries in a railed child, which exits by itself within 30 s with no listen, connect, lock or database outside its temp folder"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "npm run check:smoke: PASS 36 of 36 entries; ledger worker-start=37 env-override=37"
        status: pass
    human_judgment: false
  - id: D4
    description: "check:realpath-mocks reports an alias in the seeded-dashboard config"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "node scripts/check-realpath-mocks.ts --self-test: 26 of 26, PASS (config-seeded-dashboard-alias-refused); npm run check:realpath-mocks: 0 violations"
        status: pass
      - kind: unit
        ref: "test/unit/realpathMockGate.test.ts: 11 passed"
        status: pass
    human_judgment: false

duration: 26min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 11: Types at Zero, the Last Red Tests and the Import Smoke Summary

**The type check passes on TypeScript 7 and 6, the census, config and spawn-gate tests are green again, and `npm run check:smoke` imports all 36 entry points under real Node in railed children with nothing opened, connected or locked**

## Performance

- **Duration:** 26 min
- **Started:** 2026-12-15T00:03:06Z
- **Completed:** 2026-12-15T00:29:23Z
- **Tasks:** 3, plus the mock-gate item
- **Files modified:** 37

No full suite was run. W2 (26-12) runs it.

## Task 1 (tracer): the type check

At the start, three errors on both compilers and one on the dashboard, the four 26-09 named:

| Error | Fix |
|---|---|
| `twoStageSigint.test.ts:169-170`, `process.listeners('SIGINT')` is typed per signal under @types/node 26 | The two arrays are declared `typeof sigintBefore` / `typeof sigtermBefore`. Type only (D-17 item 2) |
| `test/fixtures/viMockGate/valid.fixture.ts:12`, `import('./valid-target')` has no extension | `import('./valid-target.ts')`. The extensionless form is still covered as a string on line 4 |
| `dashboard/src/main.tsx:3`, side-effect import of `./index.css` | `dashboard/src/vite-env.d.ts` with `/// <reference types="vite/client" />`. No screen change (D-13) |

`vitest.in-memory-mutant.config.ts` and @types/node 26 gave no other errors.

**Result, `npm run typecheck`:** TypeScript 7 root 0 errors, TypeScript 7 dashboard 0, TypeScript 6 root 0. `tsconfig.json` has no `exclude`. The type check was run again after every later commit and stayed at zero.

The fixture change affects what the `vi.mock` gate parses, so its own test, `test/unit/viMockGate.test.ts`, was run once: 9 passed.

## Task 2: the remaining red tests

The plan's command, with `AUD-TESTI-040` added, first run: 46 files, 3 tests failed. After the fixes: **46 files, 303 tests, all passed.**

| Test | Before | Cause | Fix |
|---|---|---|---|
| `ethersV6ToolboxConfig` > eslint and typescript-eslint installed | fail | It pinned ESLint 9 | ESLint 10 and typescript-eslint 8, each at an exact version (D-18, D-03) |
| `ethersV6ToolboxConfig` > targets ES2022 | fail | `JSON.parse` of tsconfig.json, which has comments since D-16 | Read with `ts.readConfigFile` |
| `signingCensusGate` > self-test | fail (101 of 102) | Flag 7 wraps the `fs` read functions on the module object. The census's own reads go through its `import * as fs` namespace, which does not see the wrap without `syncBuiltinESMExports()`, so the recorder missed the fixture sources | `syncBuiltinESMExports()` after the wrap and after the restore. 102 of 102 |

The other tests 26-09 and 26-10 listed (recordings self-test, the gates, the fixture tests) passed with no change. Named in the operator's list, all passed: `AUD-DB-026` (2), `preflightKeys` (5), `AUD-DB-034`, `AUD-DB-043` (3), `AUD-SCRIPTS-016`, `AUD-SCRIPTS-020` and `AUD-TESTI-040`.

No child that exits 0 with no output passes in the changed tests. The only changed test that reads a child is `signingCensusGate`; it requires exit 0 and the self-test lines.

**Stale chain tip.** It did not come back. `AUD-BUY-001`, the world where 26-10 met it, passed twice, so the block 26-10's harness mines before the child starts still covers it. No harness or bot change was needed.

**The rail ledger of the run.** Five `env-read-blocked` entries for the repo `.env`: children started with `VITEST` unset and the repo as cwd. These are the env tests, and the rails blocked the reads as designed. Six `net-allow`, all `127.0.0.1`.

### Child starts 26-09 changed and never ran

| Script | How it was exercised | Result |
|---|---|---|
| `db-upgrade` | `AUD-DB-034`, `AUD-DB-043`, `AUD-SCRIPTS-016`, `AUD-SCRIPTS-020` run it as a child | passed |
| `deliberate-buy` | `AUD-BUY-001`, `AUD-SCRIPTS-004` start it, and it starts `node src/main.ts` | passed |
| `revert-proof` | Its exported `realRunner` from a scratch script, on `test/realpath/globalRejection.test.ts`. No revert, no proof | exit 0, 8 of 8 tests, `verdict: untouched`, ledger ok, 0 non-loopback, 0 Telegram |
| `check-knownbug-flips` | `--self-test` | 14 of 14 |

`check-knownbug-flips`' `runRealpath` starts the whole realpath project, so it was not run. Its child is the same form `realRunner` ran (`node scripts/verify-prod-untouched.ts ... -- node node_modules/vitest/vitest.mjs run ...`), and W2 runs that form too. The census self-test also ran directly: 102 of 102.

### ts-node in test comments

Gone from 25 places in 22 files. What is left:
- `test/unit/rails/childRails.test.ts`, 4 lines. These are refusal inputs (`npx ts-node`, `-r ts-node/register`, `--require=ts-node/register/transpile-only`) that the spawner must refuse. They stay; 26-16's AC-49 list should name them.
- The fork-rehearsal command in `test/rails/vitest.fork-rehearsal.config.ts` was changed here to one line on plain node. Neither later plan owns it: 26-13 is the Ctrl+C proof, and 26-16's operator command is the real fork run, not this Hardhat-free rehearsal.
- `twoStageSigint.test.ts`: the comment said the cleanup stops at `require('./utils/db')`. 26-03 replaced that require with a static import, so the comment now says only what the filter allows. Its assertions, titles and setup are unchanged (D-17 item 2).
- `scriptsStatic.ts`: the comment said its compiler options mirror tsconfig.json. They are the pre-Phase-26 options. A scratch check showed all 65 relative imports of the 35 scripts still resolve with them; the only diagnostics are TS5097, which the fixture does not read. Only the comment changed.

## Task 3: the import smoke

`npm run check:smoke` (`node scripts/import-smoke.ts`), about 10 s. **36 entries = 34 `scripts/*.ts` + 2.** Every npm script target is one of them.

Final run, on HEAD `f702e46f`: **PASS 36 of 36**. Ledger: 37 files, `worker-start=37 env-override=37` (36 entries plus the db-init seed child), nothing else. Every line was `listen=0 connect=0 rails=full`:

| Entry | ms | Databases opened |
|---|---|---|
| scripts/audit-honeypot-checker.ts | 267 | 0 |
| scripts/backup-state.ts | 150 | 0 |
| scripts/capture-baselines.ts | 338 | 0 |
| scripts/capture-launch.ts | 287 | 0 |
| scripts/check-commit-taxonomy.ts | 156 | 0 |
| scripts/check-empty-files-selftest.ts | 178 | 0 |
| scripts/check-knownbug-flips.ts | 289 | 0 |
| scripts/check-mythril-report.ts | 180 | 0 |
| scripts/check-real-db-migration.ts | 387 | 0 |
| scripts/check-realpath-mocks.ts | 355 (432 on HEAD) | 0 |
| scripts/check-recordings-compared.ts | 154 | 0 |
| scripts/check-signing-census.ts | 356 | 0 |
| scripts/check-vi-mock-paths.ts | 327 | 0 |
| scripts/db-init.ts | 290 | 0 |
| scripts/db-upgrade.ts | 294 | 0 |
| scripts/deliberate-buy.ts | 140 | 0 |
| scripts/forensic-db.ts | 159 | 0 |
| scripts/fork-capture.ts | 280 | 0 |
| scripts/fork-results-extract.ts | 152 | 0 |
| scripts/import-smoke.ts | 150 | 0 |
| scripts/nac01-exact-value-check.ts | 148 | 0 |
| scripts/pause.ts | 265 | 0 |
| scripts/preflight.ts | 157 | 0 |
| scripts/recover-sell-ladys.ts | 258 | 0 |
| scripts/red-proof-bot-wiring.ts | 345 | 0 |
| scripts/red-proof-conversions.ts | 344 | 0 |
| scripts/resume.ts | 251 | 0 |
| scripts/revert-proof.ts | 361 | 0 |
| scripts/run-fork-suite.ts | 145 | 0 |
| scripts/telegram-login.ts | 289 | 0 |
| scripts/triage-report.ts | 156 | 0 |
| scripts/update-recordings.ts | 265 | 0 |
| scripts/verify-prod-untouched.ts | 155 | 0 |
| scripts/vitest.in-memory-mutant.config.ts | 241 | 0 |
| src/bot.ts | 807 (1366 on HEAD) | 2, both `bot.db` in its temp folder |
| src/main.ts | 271 | 0 |

`src/bot.ts` opens its database twice when imported: `openGuardedDb` reads the schema facts through a read-only open, then opens it read-write (24-14, AUD-DB-006). Both opens were on the temp copy.

### What the smoke checks in each child

The parent (`scripts/import-smoke.ts`):
- Computes the list and fails if it is empty. After the last child it fails if the entries run differ from the list.
- Seeds one database with `scripts/db-init.ts` in a temp folder.
- Starts `importProbe.ts <entry>` through `spawnRailedChild` with:
  - the inert test env and the rails preload;
  - a fresh temp folder as cwd;
  - `DB_PATH` set to a copy of the seed;
  - a 30 s limit;
  - one shared ledger run, `case-import-smoke-*`.
- Fails an entry on any of:
  - no exit within 30 s, or a non-zero exit;
  - not exactly one result line (a child that exits 0 with no output fails);
  - a different entry name in the result, or `rails` not `full`;
  - an import error, or an import that did not complete;
  - any `listen` or `connect` call;
  - a database outside the child's temp folder (compared by real path);
  - any change in the machine-wide lock folder (`defaultLockDir()`: names, sizes, times), compared before and after each child.
- Reads the ledger at the end and fails on any kind other than `worker-start` and `env-override`. That covers a blocked `.env`, `data/` or database access, any network attempt (allowed or denied) and Telegram.

The probe (`test/rails/probes/importProbe.ts`):
- Refuses any entry not on the same computed list.
- Reads the rails' state and wrapper mark.
- Wraps `net.Server.prototype.listen` and `net.Socket.prototype.connect` around the rails' wrappers, which still decide.
- Wraps better-sqlite3's native `Database` class and records each filename. Before the import it checks the recorder with one in-memory open of its own; if that open is not recorded, it reports an error.
- Imports the entry and prints its line from `beforeExit`. It never calls `process.exit`.

**`recover-sell-ladys.ts`:**
- Before the first smoke run its lines were checked: unchanged since 993689fb. Its module scope is the env loader, ethers, constants and functions, and the sell runs only from `runCli()` under `if (import.meta.main)`.
- The probe passes the entry only as an argument. `import.meta.main` is true only for the module Node started, which is the probe.
- `VITEST=true` makes the env loader return before it reads any `.env`. The ledger shows no network attempt.

## The mock-gate item

`check:realpath-mocks` reads companion configs when the config is this repository's `vitest.config.ts`. Today there is one: `test/realpath/operator/vitest.seeded-dashboard.config.ts`.
- **How it is read.** By its project name, `realpath-seeded-dashboard`, with its `setupFiles` resolved from the root it sets (the repository root). A wrong base leaves them "not a file", which fails closed.
- **Results.** Its problems and setup files join the same single scan, and the report line names it.
- **Self-test.** New case `config-seeded-dashboard-alias-refused`; 26 of 26.
- **Real gate.** 95 vi uses in 421 files, both configs checked (2 setup files each), 0 violations.
- **`realpathMockGate.test.ts`.** 11 passed.

The first run on the real config found two things, and the gate reported both:
1. The seeded config wrote `root,` as a shorthand, which the gate's plain `key: value` reader refuses as unreadable. The config now writes `root: root` (the same value) with a comment.
2. The gate resolved `setupFiles` from the config's own folder. That is right for `vitest.config.ts` at the root, but not for this config, which sets `root` to the repository root. Each companion entry now names its base.

## Edited assertions (NAC-02)

Each new form is at least as strict as the old one. None is a D-12 correction, so there are no D-12 commits.

1. **`ethersV6ToolboxConfig.test.ts`, the lint versions.**
   - Title before: `eslint 9 and typescript-eslint are installed`.
   - Title after: `eslint 10 and typescript-eslint 8 are installed at exact versions`.
   - `toMatch(/^[\^~]?9\./)` is now `toMatch(/^10\.\d+\.\d+$/)`.
   - `toMatch(/^[\^~]?8\./)` is now `toMatch(/^8\.\d+\.\d+$/)`.
   - Stricter: a caret or tilde range now fails.
2. **`ethersV6ToolboxConfig.test.ts`, targets ES2022.** `expect(target).toBe('ES2022')` is unchanged. The file is now read by `ts.readConfigFile`, and a new `expect(parsed.error).toBeUndefined()` was added.
3. **`realpathMockGate.test.ts`, config cases in-process.** `checkVitestConfig(file)` is now `checkVitestConfig(file, c.project)`. Each case's expected kinds are unchanged; a case with no project reads `realpath` as before.
4. **`realpathMockGate.test.ts`, the whole-tree case.** Added: `scan.companions` equals the seeded config, project `realpath-seeded-dashboard`, no problems, and the two setup files. The existing assertions and the report-line regex are unchanged.

Lists that gained an entry (not assertions):
- `spawnSites.test.ts` `COMPUTED_IMPORT_FILES` gained `test/rails/probes/importProbe.ts`, with its reason. The probe has to `import()` the entry its parent names. Only that check is relaxed, for that file, as for the three other probes.
- `entryEnvFirst.test.ts` `ENV_FREE_SCRIPTS` gained `scripts/import-smoke.ts`.

Not assertions: the `twoStageSigint` type annotations and comment, and the `valid.fixture.ts` specifier (Task 1).

## fixedBug / knownBug

The TypeScript parser listed every `fixedBug(` and `knownBug(` call under `test/` with its full source text, at 993689fb and at HEAD: **472 calls (457 fixedBug, 15 knownBug) in 265 files, byte-identical.**

## Suppressions and casts under test/

| Item | 993689fb | HEAD |
|---|---|---|
| `@ts-` directives | 19 | 19 |
| `as any` | 172 | 172 |
| `as unknown as` | 510 | 510 |

No line added under `test/` or `scripts/` has a suppression, a cast of either kind, `.skip`, `.skipIf` or `.todo`. While writing the probe I first wrote one `as unknown as`; it was replaced with `Reflect.get` before any commit.

No recording, census floor, Phase 24 proof record or hash changed: `git diff --stat 993689fb HEAD` over `test/realpath/recordings`, the Phase 24 proofs and `scripts/signing-census-exceptions.json` is empty.

## Task Commits

1. **Task 1 (tracer): zero errors on TypeScript 7 and 6** - `d5c342f1` (fix)
2. **Task 2: the remaining tests broken by the switch** - `cb7edef1` (fix)
3. **Deviation: the launcher seam's computed require** - `e6e5e288` (fix)
4. **Task 3: the import smoke** - `1d530f21` (feat)
5. **The mock-gate item** - `f702e46f` (fix)

The tracer gate: `npm run typecheck` was run again after the last Task 1 edit and passed before Task 2 started.

## Decisions Made

See key-decisions above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The spawn-site gate was red at 993689fb**
- **Found during:** Task 3, when `spawnSites.test.ts` was run for the probe's allowance.
- **Issue:** 26-10 Task 2 changed `launcherForwardSeam.cjs` to `require()` the ESM builds of ethers and axios by a computed path. The gate refuses that in test files. 26-10 had run `spawnSites.test.ts` in Task 1, before that change.
- **Fix:** Neither package exports those subpaths, so the seam names the same files by literal relative path (`../../../../node_modules/ethers/lib.esm/index.js`, `.../axios/index.js`). Its one-copy refusal stays.
- **Verification:** spawnSites, entryEnvFirst, AUD-BUY-001 and AUD-SCRIPTS-004: 26 passed.
- **Committed in:** `e6e5e288`

**2. [Rule 1 - Bug] The smoke's first database recorder recorded nothing**
- **Found during:** Task 3, on the first smoke run.
- **Issue:** `src/bot.ts` showed `databases=0`, but `src/utils/db.ts` opens the database at module scope. A scratch check showed why: Node gives an ES module importer the exports captured when the package was first required, and the rails require better-sqlite3 first, so replacing `module.exports` reached no importer.
- **Fix:** The probe wraps the native addon's `Database` class in `require.cache`, found by shape as the rails find it (better-sqlite3 13 loads `prebuilds/win32-x64.node`). It checks the recorder with its own in-memory open before the import. With the check in place and no addon found, all 36 entries failed, so the check fails closed. After the fix `src/bot.ts` shows its 2 opens.
- **Committed in:** `1d530f21`. The hollow version was never committed.

**3. [Rule 3 - Blocking] The seeded config's shorthand `root` and its setup base** (the mock-gate commit, `f702e46f`). See the mock-gate section above.

**4. [Rule 3 - Blocking] The smoke's wiring beyond the plan's file list**
- The probe in `spawnSites.test.ts` `COMPUTED_IMPORT_FILES`.
- `import-smoke` in `requireNodeFloor`'s `TOOLS`.
- `src/main.ts` removed from `knip.json`'s entries, the hint 26-09 and 26-10 left. knip: clean.
- **Committed in:** `1d530f21`

**5. Runs the plan's lists do not name, each for a change made here:**
- `viMockGate.test.ts`, for its fixture.
- `entryEnvFirst`, `spawnSites`, `AUD-SCRIPTS-004` and `realpathMockGate`.
- `check:cycles` (0 violations) and knip.
- The census and knownbug-flips self-tests.
- `revert-proof`'s runner on one file.

No full suite, revert proof or mutation check was run.

**6. A comment no longer true was corrected** (`scriptsStatic.ts`; see Task 2).

**Total deviations:** 6 (3 blocking, 1 bug in new code, 1 set of extra runs, 1 stale comment).
**Impact on plan:** None on scope.

## Issues Encountered

- `package.json` fails `prettier --check` at 993689fb already. It is outside the format scope (`*.{ts,mjs,cjs}` at the root) and was left as it was.
- The children still print Node 26's `localStorage` ExperimentalWarning from `store2` (26-10 notes it).
- A first census self-test run was read from a file, not cut by a pipe.

## Findings

None. No bug was found in `src/`. No money-path outcome changed, and the singleton guard, process lock and direct-entry guard behaved: the bot refused to start in every import, and no child took a lock.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

**For 26-12 (W2)**
- **Gate script.** Add `npm run check:smoke` to `wave-gate.sh` (about 10 s; `src/bot.ts` is the slowest entry at about 1 s).
- **Already exercised here.** The type check passes. `spawnSites.test.ts` is green again (it was red at 993689fb).
- **The mock gate's report line** now names the seeded config before `vitest.config.ts`. AUD-TESTI-040's one scan also reads it, so it is still one scan.
- **check-knownbug-flips.** Its full-project `runRealpath` child has not been run under plain node. W2's wrapped suite runs the same command form.
- **Expected ledger entries.** The env tests write five `env-read-blocked` entries for the repo `.env`, blocked by design.

**For 26-15:** `.github/workflows/test.yml` line 54 still says the realpath project may carry the ethers alias (26-10's note). CI should run `npm run check:smoke` as a blocking step (SPEC).

**For 26-16:** AC-49's ts-node search outside `contracts/` and `.planning/` will also list the four refusal inputs in `test/unit/rails/childRails.test.ts`.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*

## Self-Check: PASSED
