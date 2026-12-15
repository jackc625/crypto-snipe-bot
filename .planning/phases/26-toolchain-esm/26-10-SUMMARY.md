---
phase: 26-toolchain-esm
plan: 10
subsystem: testing
tags: [esm, rails, singleton-guard, registerHooks, ethers, flashbots, realpath-harness]

requires:
  - phase: 26-toolchain-esm
    provides: "the root package on ES modules under plain node (26-09); TS_RUNNER as the one place that named ts-node (26-04)"
provides:
  - "Test children start as node <file>.ts with no runner in front; every -r, --require, --import and --loader is still refused"
  - "test/rails/probes/duplicateLoadProbe.ts: casing, junction and ?query second loads, and the registry the boot graph fills"
  - "test/helpers/recordLoads.ts: what a railed child loaded (a registerHooks load hook) and what of it ran (V8 coverage)"
  - "The real-path harness loads ethers as production does and hooks both copies"
  - "check:realpath-mocks refuses any resolve key on the realpath project"
affects: [26-11, 26-12, 26-15, 26-16]

actuals:
  tokens: 26898
  tasks: 2
  commits: 2
plan_head_before: c51a845855f94bbc1b8632a988383ee282a61d18
plan_head_after: 621e7b173147cd2ce23bc1efbd58d2c92c6face4

tech-stack:
  added: []
  patterns:
    - "A fixture that reports what it loaded calls recordLoads() first and loads the code under test with a dynamic import()"
    - "What ran, as opposed to what was loaded, comes from recordEvaluations(): Node loads an ES module's whole graph before it runs any of it"
    - "A second copy of an ES module is made with a ?query import; a require.cache delete no longer reloads anything"
    - "A test socket for ethers is built with the function form on ethers' own CommonJS ws module, as src/utils/provider.ts builds it"

key-files:
  created:
    - test/rails/probes/duplicateLoadProbe.ts
    - test/helpers/recordLoads.ts
  modified:
    - test/rails/spawnRailedChild.ts
    - test/unit/guards/singleton.test.ts
    - test/unit/rails/spawnSites.test.ts
    - test/unit/mainEntry.test.ts
    - test/integration/fixtures/loadedModulesProbe.ts
    - test/integration/fixtures/dbUpgradeChild.ts
    - test/integration/dbUpgradeNodeFloor.test.ts
    - test/realpath/harness/chain.ts
    - test/realpath/harness.test.ts
    - scripts/check-realpath-mocks.ts
    - test/unit/realpathMockGate.test.ts
    - vitest.config.ts
    - test/realpath/operator/vitest.seeded-dashboard.config.ts
    - test/realpath/triage/fixtures/launcherForwardSeam.cjs
    - test/realpath/triage/fixtures/deliberateLauncher.ts
    - .planning/audit/ledger/TESTI.json

key-decisions:
  - "Fixtures record loads with one shared helper (test/helpers/recordLoads.ts), not four copies of the hook"
  - "db-upgrade's floor case reads what ran from V8 precise coverage, because a load hook sees the script's whole import graph before the floor refuses"
  - "loadedModulesProbe reads each module's export names from the source Node loaded, parsed by sourceGraph's exportedNames, since an ES module has no module.exports to read at exit"
  - "The duplicate-load probe reports SAME_INSTANCE as an OTHER_ERROR when a second load gives back the first copy, so a mode that loads nothing twice can never pass"

patterns-established:
  - "A child that loads src/ is node <file>.ts through spawnRailedChild; the spawner adds nothing to its arguments"

requirements-completed: [TOOL-05]

coverage:
  - id: D1
    description: "Test children run on plain node with no runner, and the spawner still refuses every code-loading flag"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "Task 1 command: 34 files, 371 tests passed (test/unit/rails, guards, mainEntry, env and the eight integration files)"
        status: pass
      - kind: other
        ref: "node scripts/check-real-db-migration.ts --self-test: PASS (25/25)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A second load of each guarded module is refused under ESM (casing alias, junction, ?query), and the boot graph registers the six names once each"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "test/unit/guards/singleton.test.ts (43 cases, 7 per module plus the boot shape)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A real-Node load of src/main.ts loads the floor, the env loader and the lock, in that order, and nothing stateful"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "test/unit/mainEntry.test.ts#(4) the boot entry imports nothing stateful and loads the bot only inside startBot"
        status: pass
    human_judgment: false
  - id: D4
    description: "The real-path harness runs on both ethers copies with the fake transport on each; the Flashbots recordings are byte-equal"
    requirement: TOOL-05
    verification:
      - kind: integration
        ref: "Task 2 command: 7 files, 104 tests passed, 10 flashbots recordings matched"
        status: pass
      - kind: unit
        ref: "test/realpath/harness.test.ts#seam self-check: installSeams throws when either ethers copy lacks the fake transport"
        status: pass
    human_judgment: false

duration: 16min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 10: The Test Harness on ES Modules Summary

**Test children run as plain `node <file>.ts`; the singleton guard is shown to refuse a casing, junction or `?query` second load under ESM; and the real-path harness loads the two ethers copies production loads, with the fake transport on both**

## Performance

- **Duration:** 16 min
- **Started:** 2026-12-14T23:42:14Z
- **Completed:** 2026-12-14T23:58:40Z
- **Tasks:** 2
- **Files modified:** 29

`npm test` was not run, as planned. It stays red until 26-11.

## Task 1: plain-node children and the ES module probes

The line in `spawnRailedChild` that put ts-node in front of a `.ts` file is gone. Every existing refusal stays. The rails preload on NODE_OPTIONS is still applied last.

Test run, Node 26.15.0: **34 files, 371 tests, all passed.** The first run had one failure: `hardhatChildEnv.test.ts` (d) still expected `__dirname` in `test/fork/setup.ts`, which 26-09 changed to `import.meta.dirname`. It was fixed and the whole command was run again.

The rail ledger of the run shows denials only from the rails' own probes: `192.0.2.1` (netDeny, childProbe), `rail-probe.invalid` and four refused Telegram calls in `notifierRefusal.test.ts`. No relay, RPC host or Telegram call came from a test child.

### The duplicate-load modes

| Mode | What it does | Why its test fails without the guard |
|---|---|---|
| `casing` | Imports the module, then the same file with the first letter of its name in the other case | Node keeps ES modules by URL, so the alias is a second module that runs again. Without the guard the second import succeeds and the probe prints `LOADED_TWICE`; the test expects `THREW SINGLETON_DUPLICATE <alias path>` |
| `junction` | Imports the module, then the same file through a temp directory junction to its folder, under `--preserve-symlinks`. A `registerHooks` resolve hook maps the alias's own imports back to the real folder | The alias path is a new URL and a new identity. Without the guard it loads and the probe prints `LOADED_TWICE`; the test expects `THREW SINGLETON_DUPLICATE` with a `csb-dup-probe-` path |
| `query` | Imports the module, then the same file with `?again=1` | It replaces the `cache` mode: under ESM deleting a `require.cache` entry reloads nothing. The `?query` copy has the same file name and epoch, so the guard throws. Without it the probe prints `LOADED_TWICE`; the test expects `THREW SINGLETON_DUPLICATE <real path>` |
| `single` | Imports each listed module once, prints `LOADED_ONCE`, then `REGISTERED` with the names in the registry `src/guards/singleton.ts` keeps on `globalThis` | The boot-shape test loads `src/main.ts`, `src/bot.ts`, then the six modules by name, and expects all six names: nonceAuthority, chainStop, exitManager, antiRugRegistry, exitEngine and antiRugDetector. A `registerSingleton` that registers nothing leaves the list empty |

The probe never reports success by mistake:
- A first load that throws is reported as `OTHER_ERROR`, never as the refusal.
- A second load that gives back the first copy is reported as `OTHER_ERROR SAME_INSTANCE`. A mode that loaded nothing twice cannot pass.

The junction is removed with `unlinkSync`, then `rmdirSync`, in a `finally` and again on `exit`. After both runs no `csb-dup-probe-` folder was left in the temp folder, and `git status` showed `src/` untouched.

No case was found where the guard, the process lock or the direct-entry guard does not fire under ESM.

### Load records

`test/helpers/recordLoads.ts` registers a `module.registerHooks({ load })` hook. It records each file in load order and returns Node's own result unchanged. Four fixtures call it first and then load the code under test with `import()`: `loadedModulesProbe`, `dbUpgradeChild`, `preflightDbChild` and `preflightLoadedChild`. Each keeps its output shape.

One case needed more than a load record. `dbUpgradeNodeFloor`'s "refuses an older Node" case says nothing but the env loader and the floor modules ran before the refusal. Node loads `db-upgrade.ts`'s whole import graph before it runs any module of it, so a load record lists the whole graph. `recordEvaluations()` answers what ran: in V8's precise coverage, an ES module's top-level function is entered once when the module is linked and again when it runs. I measured this in a scratch folder (count 1 for a module that a `process.exit` kept from running, 2 for one that ran) before I used it. `dbUpgradeChild` prints a second line, `EVALUATED [...]`, and that case reads it.

`AUD-SCRIPTS-020-midbackup.ts` imports the `fs` module object as its default export, wraps `writeSync` and calls `syncBuiltinESMExports()`.

The three fixtures whose tests 26-11 runs were checked directly, as railed children started from a script in the scratch folder: `preflightDbChild`, `preflightLoadedChild` (both stopped at bad settings and run fully) and `midbackup` (it paused after its `backup: ... (verified)` line and wrote the pause file). Their test files were not run.

## Task 2: two ethers copies in the real-path harness

Test run: **7 files, 104 tests, all passed.**

- `flashbots-v2.test.ts` and `flashbots-v3.test.ts` compare 10 recordings, and all 10 matched byte for byte. No recording was written, and `git status` shows nothing under `test/realpath/recordings/`.
- The case ledgers of the launcher worlds were taken and removed by their own tests, which assert loopback-only traffic.

### The two-copies check in installSeams

1. The `FetchRequest` this file imports (the ESM build, resolved as `src/` resolves it) must differ from the CommonJS one `require('ethers')` gives. If they are the same, the error says an ethers alias may be back in the Vitest config.
2. The Flashbots library's own `require('ethers')` must be that CommonJS copy.
3. The fake `getUrl` is registered on both copies. Each copy is then checked separately (`new FetchRequest(...).getUrlFunc === fetchHook`), and the error names the copy that missed.
4. The WebSocket class is swapped on ethers' CommonJS `ws` module. The check builds a provider the way `src/utils/provider.ts` does: the function form, on the live module. A `wsExports` target the bot does not read still throws.

Every error still contains "did not reach".

The new self-test, `installSeams throws when either ethers copy lacks the fake transport`, replaces the getUrl of one copy at a time and expects the throw that names it. It then puts the hook back and expects a clean pass.

The Flashbots health check in the launcher child passed through the forwarded ESM hook. The rails would have denied `relay.flashbots.net` if the request had left the hook.

### Gate, configs and fixtures

- **Vitest configs.** Neither has an alias. `check:realpath-mocks` now reports any `resolve` key on the realpath project as `config-alias`, the old ethers alias included. Three config self-test cases were added: no resolve key passes; the old alias is refused; an empty alias plus `conditions` gives two refusals. Self-test: 25 of 25.
- **The real gate run.** 94 vi uses in 421 files, 0 violations.
- **launcherForwardSeam.cjs.** It loads the ESM builds of ethers and axios by file, through `require()`. A check in scratch showed these are the same instances the bot's `import` gets. It hooks both ethers copies and refuses to install if only one copy is loaded.
- **buyKillChild.ts.** It hooks both copies. `require.resolve` became `import.meta.resolve`, also in `deliberateLauncherEntry.ts`.

## Self-test, triage and knip

| Check | Result |
|---|---|
| `node scripts/check-real-db-migration.ts --self-test` | PASS (25/25), up from 24 of 25 |
| `node .planning/audit/tools/check.ts --stage triage` | `RESULT PASS stage=triage fail=0 pending=0 warn=0`, run once, after the ledger row was removed |
| `npm run knip` | clean. One configuration hint, already reported by 26-09 for 26-11: `src/main.ts` is a redundant `entry` pattern |
| `npm run typecheck` | the same 3 errors as at 26-09, all in `test/` and left for 26-11. The new and changed files add none |

The `duplicateLoadProbe.cjs` row recorded `findings: none` and was removed in the Task 1 commit. No new child fixture needed a `knip.json` entry: the new probe matches `test/rails/probes/*.{ts,cjs}`, and `recordLoads.ts` is imported.

## Suppressions and casts under test/

| Item | f23bf9b5 | After |
|---|---|---|
| `@ts-` directives | 19 | 19 |
| `as any` | 172 | 172 |
| `as unknown as` | 510 | 510 |

No line with `fixedBug(` or `knownBug(` changed.

## Edited assertions (NAC-02)

Each new form is at least as strict as the old one.

1. **`singleton.test.ts`, boot shape.**
   - Title before: `plain Node: all four guarded modules load once each in one process, dependents first`.
   - Title after: `plain Node: src/main.ts, then src/bot.ts, registers each of the six guarded modules exactly once`.
   - Before: four modules loaded, `LOADED_ONCE`.
   - After: `main.ts`, `bot.ts` and all six modules loaded; `LOADED_ONCE`, plus `REGISTERED` equal to the six names.
2. **`singleton.test.ts`, the old cache case (once per module).**
   - Title before: `plain Node: delete require.cache and reload is refused`.
   - Title after: `plain Node: a ?query re-import of the same file is refused`.
   - The expected line is unchanged: `THREW SINGLETON_DUPLICATE <real path>`. The `closes-finding: AUD-TX-004` marker stays.
   - The cases per module are still 7.
3. **`singleton.test.ts`, one normal load (per module).** Added: the registry holds the module's name exactly once.
4. **`spawnSites.test.ts`, the allowance case.**
   - Before: `the computed-require allowance relaxes only a plain require of a computed path`. It accepted `require(aliasPath)` and flagged a computed `import()`.
   - After: `the computed-import allowance relaxes only an import() of a computed path`. It accepts `await import(aliasPath)` and flags `require(aliasPath)`, the banned module, and the banned module cast `as string`.
   - The allowance covers the same three files. The main gate assertion is unchanged.
5. **`mainEntry.test.ts` (4).**
   - Before: the loaded files, sorted, equal the set of five; the one `require()` names the bot and sits inside `startBot`.
   - After: the loaded files, in load order, equal `[main, floor, legacy env loader, env loader, lock]`. The entry has no `require` or `createRequire`. Its one `import()` names the bot and sits inside `startBot`.
6. **`mainEntry.test.ts` (5).**
   - Title before: `(5) src/bot.ts: the first statement is the direct-entry guard and require.main refuses`.
   - Title after: `(5) src/bot.ts: the first statement is the direct-entry guard and import.meta.main refuses`.
   - The block matched was `require.main === module` and is now `import.meta.main`; the rest is unchanged.
   - `ENTRY_TEST_5` in `scripts/red-proof-conversions.ts` was changed with it. The script was not run.
7. **`hardhatChildEnv.test.ts` (d).** The expected cwd text `path.resolve(__dirname,'..','..','contracts')` is now `path.resolve(import.meta.dirname,'..','..','contracts')`.
8. **`dbUpgradeNodeFloor.test.ts`, refuses an older Node.**
   - Before: from the `LOADED` list, nothing but the script, the floor modules and `src/env/` loaded.
   - After: `LOADED` still contains the three files it did. The `EVALUATED` line must be printed and must contain both floor modules and the env loader. Nothing else may have run, the script's own body included.
9. **`realpathMockGate.test.ts`.**
   - The WR-26 config case title ends `and any resolve.alias entry, are refused` (was `a second resolve.alias entry`). Its config text uses `import.meta.dirname`.
   - The whole-tree case title is now `the real config passes with no alias, ...` (was `with exactly the ethers alias`).
   - The self-test total counts the config cases, and the output must also show `PASS (config-ethers-alias-refused)`.
   - A new case runs the config self-test cases in-process.
10. **`check-realpath-mocks.ts` self-test `bare-ethers-refused`.** Expected `unresolved`, now `forbidden-mock`. Since 26-09's D-16 `paths` entry, the resolver finds a bare `ethers`. The case still requires a refusal.
11. **`AUD-TESTI-040.test.ts`, `CASE_TITLE`.** It follows the renamed case: `the real config passes with no alias`. The case's limit and its one scan are unchanged, and its `fixedBug` call is untouched. The test was not run; a count shows exactly one case title starts with the new text.

## Task Commits

1. **Task 1 (tracer): plain-node children and the ES module probes** - `36298358` (test)
2. **Task 2: two ethers copies in the real-path harness** - `621e7b17` (test)

The tracer gate: Task 1's command was re-run in full after its last edit and passed. Task 2 started after that.

## Decisions Made

See key-decisions above. The probe keeps the result-line contract (`THREW`, `OTHER_ERROR`, `LOADED_TWICE`, `LOADED_ONCE`, `NOALIAS`) and adds one line, `REGISTERED`, in mode `single`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `hardhatChildEnv.test.ts` (d) pinned `__dirname`**
- **Found during:** Task 1, first test run
- **Issue:** It read `test/fork/setup.ts` as text, and 26-09 had changed that text to `import.meta.dirname`.
- **Fix:** The expected text follows the file. Assertion 7 above.
- **Committed in:** `36298358`

**2. [Rule 3 - Blocking] A load record cannot show what ran under ESM**
- **Found during:** Task 1, while reading `dbUpgradeNodeFloor.test.ts`
- **Issue:** The plan's `registerHooks({ load })` records the whole static graph. Read that way, the floor case would list `src/utils/dbSchema.ts` and the rest of the graph, and it would fail.
- **Fix:** `recordEvaluations()` (V8 precise coverage) and an `EVALUATED` line in `dbUpgradeChild`. Assertion 8 above.
- **Committed in:** `36298358`

**3. [Rule 2 - Missing critical] The probes fail closed on more cases**
- **What:** `SAME_INSTANCE`, a first-load error that can never count as the refusal, and junction clean-up on `exit` as well. In `loadEnvProbe`, the `?copy=1` loader must be a different instance from the first.
- **Committed in:** `36298358`

**4. [Rule 3 - Blocking] The launcher worlds failed with a stale chain tip**
- **Found during:** Task 2, first run. Five cases failed: `AUD-BUY-001` (2) and `AUD-SCRIPTS-004` (3).
- **Issue:** I wrote the child's output to a scratch file and found the cause. The bot's preflight refused `rpc-block-age: RPC block tip stale: 30066881s > 300s tolerance`. On plain node the bot boots in under 2 s, before the session's first real-time block; under ts-node it took about 10 s.
- **Fix:** `withLauncher` mines one block at the real time just before it starts the child. The temporary output dump was removed.
- **Verification:** both files passed, 15 of 15. The child logs show `deliberate-buy.landed`, `deliberate.refused` and `flashbots.bundle.included` as the tests expect.
- **Committed in:** `621e7b17`

**5. [Rule 2 - Missing critical] buyKillChild and launcherForwardSeam hook both ethers copies**
- **Why:** The plan asked for this for the seam. For `buyKillChild` it asked only for a check. Both now refuse to start if only one copy is loaded (T-26-12).
- **Committed in:** `621e7b17`

**6. AUD-TESTI-040 follows the renamed gate case.** Assertion 11.

**Total deviations:** 6 (3 blocking, 2 missing critical, 1 follow-on rename).
**Impact on plan:** None on scope. No recording, proof record, hash, census floor or `fixedBug`/`knownBug` text changed.

## Issues Encountered

- The children print `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`. With `--trace-warnings` it comes from `node_modules/store2/dist/store2.js:264`, which `telegram` loads and which reads `globalThis.localStorage`. It is Node 26 behavior, and nothing in this plan causes it.
- The launcher child logs `notifier.telegram.failed` with `E_RAIL_NET_DENIED` for api.telegram.org. The rails deny Telegram in every railed child, by design; the seam does not forward it.
- A first self-test run's output was cut by my own `tail`, so it was run a second time into a file.

## Next Phase Readiness

**For 26-11**
- Child fixtures that start a real bot or a script against a fake node may hit the same faster-boot timing as the launcher worlds. Any test that depended on ts-node's start-up time can fail at a preflight block-age or similar check: mine a real-time block before the child starts.
- `AUD-DB-026`, `preflightKeys`, `dbUpgrade` (`AUD-DB-034`, `AUD-DB-043`, `AUD-SCRIPTS-016`, `AUD-SCRIPTS-020`) and `AUD-TESTI-040` use fixtures changed here and were not run as tests.
- Comments still name ts-node in about 22 test files, including the operator command in `test/rails/vitest.fork-rehearsal.config.ts`.
- The knip hint about `src/main.ts` in `knip.json` stands.

**For 26-15**
- `.github/workflows/test.yml` line 54 still says the realpath project "may carry only the ethers CommonJS alias". The gate now allows none.

**Gaps.** The seeded-dashboard config (`test/realpath/operator/vitest.seeded-dashboard.config.ts`) is not read by `check:realpath-mocks`, which checks the project named `realpath` in `vitest.config.ts`. If an alias came back there, `installSeams` would stop the run at its first check.

No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
