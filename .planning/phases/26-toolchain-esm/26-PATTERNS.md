# Phase 26: Toolchain & ESM - Pattern Map

**Mapped:** 2026-12-14
**Files analyzed:** 38 rows (12 new, 26 modified or grouped); the `.ts`-specifier codemod is one row
**Analogs found:** 36 / 38

Line numbers are from commit 6be3e658. Excerpts show today's CommonJS form; new files use the ESM form (`.ts` specifiers, `import.meta.*`, `import type`). 26-CONTEXT.md wins over 26-RESEARCH.md: D-14 to D-17 settle research conflicts 1 to 7.

New file names marked (suggested) are not locked by CONTEXT or SPEC.

## File Classification

### New files

| New File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/guards/nodeFloor.ts` | guard | request-response (refuse or pass) | `scripts/lib/nodeFloor.ts` + `src/guards/directEntry.ts` | exact |
| `src/twoStageShutdown.ts` | utility (state machine) | event-driven | `src/utils/exitWatchdog.ts` (leaf re-exported by `bot.ts`); body from `src/bot.ts:6673-6820` | exact |
| `scripts/check-action-pins.ts` | gate script | file-I/O | `scripts/check-vi-mock-paths.ts` (scan), `scripts/check-recordings-compared.ts` (self-test) | exact |
| `scripts/import-smoke.ts` | gate script | batch, child processes | `scripts/capture-baselines.ts` (script using `spawnRailedChild`) | role-match |
| `scripts/vitest-count-diff.ts` | gate script | transform | `scripts/run-fork-suite.ts` (`judgeForkReport`) | exact |
| `scripts/lint-report.ts` | gate script | batch, transform | `scripts/capture-baselines.ts:474-528` (`runEslint`) | exact |
| `test/rails/probes/importProbe.ts` | test probe | event-driven | `test/integration/fixtures/loadedModulesProbe.ts` | exact |
| `test/realpath/operator/ctrlCEntry.ts` (suggested) | operator test entry | event-driven | `test/realpath/operator/seededDashboardMain.ts`, `test/integration/fixtures/startupFailureChild.ts` | role-match |
| `dashboard/src/vite-env.d.ts` | config (types) | none | none | none |
| `.planning/phases/26-toolchain-esm/gate/wave-gate.sh` | gate script | batch | `.planning/phases/25-behavior-neutral-cleanup-dependencies/gate/wave-gate.sh` | exact |
| Cards OD-4, OD-5, OD-23, D-10 exception, D-11 findings | decision record | file-I/O | `.planning/audit/decisions/OD-13.json` | exact |
| New tests (bot floor, count diff, pins, smoke, lint config, program coverage, ts-node references) | test | request-response | `test/unit/nodeFloor.test.ts`, `test/unit/recordingsComparedGate.test.ts`, `test/unit/ethersV6ToolboxConfig.test.ts` | exact |

### Modified files

| Modified File | Role | Data Flow | Pattern Source | Match Quality |
|---|---|---|---|---|
| About 660 files: `.ts`-specifier codemod (`src/`, `test/`, `scripts/`, `.planning/audit/tools/`, 5 imports in `dashboard/src/lib/`) | all | transform | RESEARCH "`.ts` specifiers" (AST positions). No in-repo codemod | research only |
| `src/main.ts` | boot entry | request-response | itself | exact |
| `src/guards/directEntry.ts` | guard | request-response | itself | exact |
| `src/bot.ts` | bot | event-driven | itself, re-export at lines 131-132 | exact |
| Six `registerSingleton` modules | guard call site | none | one another | exact |
| `src/utils/provider.ts:67` | service | streaming | itself | exact |
| `scripts/lib/nodeFloor.ts` and the 33 places that call `assertNodeFloor` | utility | request-response | `src/env/loadLegacyLogOrder.ts` (side-effect module) | role-match |
| Scripts with no main guard (`recover-sell-ladys.ts` first) | CLI | request-response | `scripts/check-recordings-compared.ts:1377-1384` | exact |
| Scripts that start ts-node by path (`deliberate-buy.ts`, `db-upgrade.ts`, `check-real-db-migration.ts`, `check-knownbug-flips.ts`, `revert-proof.ts`) | CLI | child process | `scripts/run-fork-suite.ts:93` | exact |
| `scripts/check-signing-census.ts` | gate | transform | itself, lines 355-369 | exact |
| `scripts/check-realpath-mocks.ts` | gate | transform | itself, lines 60-72, 140-142, 148-156, 652-659 | exact |
| `test/rails/spawnRailedChild.ts` and its callers | test harness | child process | itself | exact |
| `test/rails/probes/duplicateLoadProbe.cjs`, `moduleScopeDb.cjs` to `.ts` | test probe | event-driven | themselves plus `tsProbe.ts` | exact |
| `test/rails/probes/{tsProbe,dotenvProbe,notifierProdPathProbe}.ts` | test probe | event-driven | themselves | exact |
| `test/integration/fixtures/loadedModulesProbe.ts` | test probe | event-driven | itself | exact |
| `test/realpath/harness/chain.ts` (`installSeams`) | test harness | streaming | itself, lines 243-309 | exact |
| `test/realpath/harness/setup.ts`, `test/unit/telegramListener.test.ts` | test setup | none | same commit as the gramjs specifier change | exact |
| `tsconfig.json`, `dashboard/tsconfig.json` | config | none | themselves plus RESEARCH "tsconfig" | role-match |
| `eslint.config.mjs` | config | none | itself plus RESEARCH "ESLint 10" | role-match |
| `vitest.config.ts` and the other Vitest configs | config | none | itself | exact |
| `package.json`, `package-lock.json`, `knip.json`, `.gitignore` | config | none | themselves | exact |
| `.github/workflows/test.yml` | CI | batch | itself | exact |
| `contracts/scripts/deploy-honeypot-checker.ts` (D-14) | CLI | request-response | `src/utils/logger.ts` | exact |
| `test/unit/env/entryEnvFirst.test.ts`, `test/unit/mainEntry.test.ts`, `test/unit/rails/{spawnSites,childRails}.test.ts`, `test/unit/ethersV6ToolboxConfig.test.ts` | gate tests | transform | themselves | exact |
| `.planning/audit/tools/*.ts` (14) and the four orchestrator `.js` helpers | tools | file-I/O | `gate/write-gate-result.cjs` (Phase 24) for the `.cjs` form | role-match |
| Docs, STATE, ROADMAP, REQUIREMENTS, SPEC | docs | none | commit `1f099353` | exact |

## Pattern Assignments

### `src/guards/nodeFloor.ts` (new guard)

**Analog:** `scripts/lib/nodeFloor.ts` lines 37-55. Same split: pure predicate, refusal line, then a function that exits.

```typescript
/** True when the version is at or above the floor. An unreadable version is below it (fail closed). */
export function isAtNodeFloor(version: string = process.versions.node): boolean {
    return nodeMajor(version) >= NODE_FLOOR_MAJOR;
}
...
export function assertNodeFloor(tool: string, opts: NodeFloorOptions = {}): void {
    const refusal = nodeFloorRefusal(tool, opts);
    if (refusal === null) return;
    fs.writeSync(2, `${refusal}\n`);
    process.exit(opts.exitCode ?? 1);
}
```

**Runs on import:** copy the last line of `src/guards/directEntry.ts` (line 49), a module-scope call after the exported functions.

**Differences from the analog:**
- It compares major, minor and patch against 26.15.0. The scripts' floor checks the major only, by design (its header, lines 8-11).
- `src/` must not import `scripts/`, so this is a second constant. A test pins it to `.nvmrc`.
- Import Node built-ins only.
- The message names 26.15.0 (AC-61). Below Node 22.18, Node's own error is the refusal (D-17 item 1).

**Test:** copy `test/unit/nodeFloor.test.ts` lines 21-48 (below, at and above the floor; unreadable version; `.nvmrc` pin).

---

### `src/twoStageShutdown.ts` (new, verbatim move)

**Analog:** `src/utils/exitWatchdog.ts`, a liveness helper kept out of `bot.ts` for the same reason (header, lines 7-12). `bot.ts` lines 131-132 show the re-export:

```typescript
import { makeExitWatchdog } from './utils/exitWatchdog';
export { makeExitWatchdog } from './utils/exitWatchdog';
```

**What moves:** `src/bot.ts:6673-6820`, the comment block through the end of `createTwoStageShutdown`. The function body stays identical (AC-47, NAC-13).

**What `bot.ts` still uses:** `TwoStageShutdown` (6854), `ShutdownBegin` (6923) and `createTwoStageShutdown` (7120). Types need `import type` / `export type`. `ShutdownLog` (6701) is not exported today and nothing else in `bot.ts` uses it.

**Keep in `bot.ts`:** `runShutdownCleanup`, `createBootShutdown` and the rest of the section from line 6822.

`test/unit/bot/twoStageSigint.test.ts:42` imports the function from `src/bot`, so the re-export keeps it working. Only its import paths and the type errors at lines 169-170 may change (D-17 item 2).

---

### `src/main.ts` (boot entry)

**Import order:** line 30 is the first statement today. The floor goes before it (D-17 item 4):

```typescript
import './guards/nodeFloor.ts';
import './env/loadLegacyLogOrder.ts';
```

**Lazy bot load (lines 305-310):** only the load changes.

```typescript
startBot: () => {
    const bot = require('./bot') as { startMultiChainBot: (opts?: { deliberateBuy?: DeliberateBuyArgs }) => unknown };
    return bot.startMultiChainBot(deliberateBuy ? { deliberateBuy } : {});
},
```

becomes `startBot: async () => { const bot = await import('./bot.ts'); return bot.startMultiChainBot(...); }`.

**Do not touch `runMain` (265-273) or `observeStart` (204-224).** They already turn a rejected start into `escalateStartupFailure` and exit 1, which is what NAC-09 needs. Add no catch around the import.

**Other edits:**
- Line 293: `if (import.meta.main)`.
- Lines 122 and 135: `import.meta.filename`.
- Header lines 5 and 9-10: the start command, and "the only repo module this file loads" now also covers the floor.

**Tests that pin this file:** `mainEntry.test.ts` (4) lines 245-269 (first statement, exact loaded-module list, and the search for `require` calls, which must now find the `import()` call) and `entryEnvFirst.test.ts` rule (a).

---

### `src/guards/directEntry.ts`, and the second guard in `src/bot.ts:7142-7147`

Keep `canonical()` (lines 23-32) and `isDirectEntry()` (35-38) as they are. They already handle Windows casing. Change two lines:

```typescript
// line 42, today
if (isDirectEntry(entryFile, require.main?.filename)) {
// line 49, today
refuseIfDirectEntry(path.join(__dirname, '..', `bot${path.extname(__filename)}`));
```

to `process.argv[1]` and `path.join(import.meta.dirname, '..', 'bot.ts')`. `import.meta.main` would describe the guard module itself, so it can't be used here. It is right for `bot.ts:7142`.

Both refusal texts (lines 19-21, and `bot.ts:7144`) name `npx ts-node`. Keep the substrings `Refusing to start` and `src/main.ts`: `test/integration/directEntryGuard.test.ts:38-41` and `mainEntry.test.ts` (5) check them. Test (5) also matches the text `require.main === module`, so it changes with the guard.

---

### The six singletons and `src/utils/provider.ts`

One-token change at each site, for example `src/utils/nonceAuthority.ts:68`:

```typescript
registerSingleton('nonceAuthority', __filename, EPOCH);   // becomes import.meta.filename
```

Others: `src/anti-rug/detector.ts:228`, `src/anti-rug/registry.ts:153`, `src/chainStop.ts:33`, `src/exitEngine.ts:5518`, `src/utils/exitManager.ts:18`. `src/guards/singleton.ts` needs comment edits only (it names `__filename` and `delete require.cache`).

`src/utils/provider.ts:67`: `createRequire(__filename)` becomes `createRequire(import.meta.filename)`.

---

### `src/bot.ts` `closeAndExit` (about line 6979)

```typescript
const closeAndExit = (): void => {
    // Close database
    const { closeDb } = require('./utils/db');
```

Add `closeDb` to the static import from `./utils/db.ts` and drop the `require`. Five test files pin the old limit and must now assert `shutdown.complete` and exit 0: `ordering/boot.test.ts`, `wsOwner.test.ts`, `AUD-API-002`, `AUD-BUY-008`, `AUD-BUY-042`. Their own failure message says so. Record it for AC-06.

---

### `contracts/scripts/deploy-honeypot-checker.ts` (D-14)

**Analog:** `src/utils/logger.ts` lines 4-10.

```typescript
import pino from 'pino';

export const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    base: undefined,
});
```

**Replace** lines 37-41 of the script. **Order matters:** today the logger is built during the import, before `dotenv.config()` on line 39, so a `LOG_LEVEL` set only in `.env` is ignored (`entryEnvFirst.test.ts:84` records this). Create the pino logger **before** the `dotenv.config()` call to keep it:

```typescript
import pino from 'pino';

const logger = pino({ level: process.env.LOG_LEVEL || 'info', timestamp: pino.stdTimeFunctions.isoTime, base: undefined });

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const log = logger.child({ module: 'deploy-honeypot-checker' });
```

This file stays CommonJS: keep `__dirname` and extensionless imports. Do not run the codemod on `contracts/`. `pino` still resolves from the root install, so CI must keep the root `npm ci` before the contracts type check; the comment at `test.yml:119-122` needs its reason updated.

---

### `scripts/check-action-pins.ts` (new gate)

**Analog for scan and exit codes:** `scripts/check-vi-mock-paths.ts` lines 280-299.

```typescript
function main(): void {
    try {
        const root = parseRoot(process.argv.slice(2));
        const files = collectSourceFiles(root);
        if (files.length === 0) throw new Error(`no .ts, .mts or .cts files under ${root}`);
        const { violations, callsChecked } = scan(files);
        if (callsChecked === 0) throw new Error(`no vi.mock-family call found under ${root}; the scan checked nothing`);
        for (const v of violations) { /* one line per violation: file:line */ }
        console.log(`check-vi-mock-paths: ${callsChecked} mock calls checked in ${files.length} files, ${violations.length} violations`);
        process.exit(violations.length === 0 ? 0 : 1);
    } catch (e) {
        console.error(`check-vi-mock-paths: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(2);
    }
}
```

- Exit 0 pass, 1 violation, 2 nothing scanned or a broken scan.
- Rule: every `uses:` is `owner/repo@<40 hex> # vX.Y.Z`.
- `--root <dir>` lets a test point it at a violating workflow in a temp folder, as this gate does for its fixtures.
- Stay offline. The tag-to-SHA match is a manual step at pin time (AC-52).

---

### `scripts/vitest-count-diff.ts` (new gate)

**Analog:** `scripts/run-fork-suite.ts` lines 56-76, an exported pure judge over a Vitest JSON report:

```typescript
export function judgeForkReport(report: unknown): ForkJudgement {
    const files = (report as { testResults?: unknown } | null)?.testResults;
    if (!Array.isArray(files)) throw new Error('not a Vitest JSON report (no testResults array)');
    ...
    for (const f of files as Array<{ name?: unknown; assertionResults?: unknown }>) {
        const file = repoRelative(typeof f?.name === 'string' ? f.name : '');
        const results = Array.isArray(f?.assertionResults) ? (f.assertionResults as Array<{ status?: unknown }>) : [];
```

- `repoRelative` (56-59) resolves against this repo. A baseline report from another folder needs its own root, or every file looks missing.
- Project comes from the first folder under `test/`, as the Phase 24 `write-gate-result.cjs` header describes.
- Report counts by pass, skip and fail. Fail on a missing file, zero tests, or "no test suite found" (AC-03). Every difference needs a written cause (AC-02).
- Fork cases: `vitest list --project fork --static-parse --json`, plus expansion of `describe.each` and loops. `capture-baselines.ts:534-552` (`countTestCalls`) counts call sites only, so it is not enough alone.

---

### `scripts/lint-report.ts` (new gate)

**Analog:** `scripts/capture-baselines.ts` lines 495-528.

```typescript
const eslint = path.join(cwd, 'node_modules', 'eslint', 'bin', 'eslint.js');
const r = spawnRailedChild(process.execPath, [eslint, 'src', '--format', 'json', '--output-file', outFile], { cwd, timeoutMs: ESLINT_TIMEOUT_MS });
// ESLint exits 1 when problems exist (expected here) and 2 on a fatal configuration error.
if (r.status !== 0 && r.status !== 1) fail(`ESLint on ${label} exited ${r.status}: ...`);
if (!fs.existsSync(outFile)) fail(`ESLint on ${label} wrote no output (exit ${r.status}): ...`);
```

Copy the by-rule and by-file totals (505-525), including `m.ruleId || '(parse-error)'` and the `fatal` list. `stableStringify` (81-95) gives sorted, diffable JSON for the committed baseline; the format precedent is `.planning/baselines/before/eslint-by-rule.json` and `eslint-by-file.json`.

**Differences:**
- Lint all four folders and print a file count for each.
- Exit non-zero on ESLint exit 2, any fatal message, or a folder with zero files. A parse error exits 1 in ESLint, so the status alone is not enough.
- The analog skips files with no messages (line 506). Count them here before skipping, or the per-folder file count is wrong.

---

### `scripts/import-smoke.ts` and `test/rails/probes/importProbe.ts` (new)

**Parent:** `scripts/capture-baselines.ts:49` is the precedent for a script importing `REPO_ROOT, spawnRailedChild` from `test/rails/`. Use it. Don't write a second spawner.

**Seed database:** `test/integration/dbInit.test.ts:24-31` runs `scripts/db-init.ts` on a temp path. In the new form:

```typescript
const r = spawnRailedChild(process.execPath, ['scripts/db-init.ts'], { envOverrides: { DB_PATH: target }, timeoutMs: CHILD_TIMEOUT });
```

Keep the default `VITEST=true`: the env loader then skips `.env` (`src/env/loadEnv.ts`), on top of the rails. Copy the seed per entry.

**Probe:** copy `loadedModulesProbe.ts`: argument check with exit 3 (30-35), the `repoRelative` guard (37-43) and the refusal of any path outside `src/` and `scripts/` (69-74):

```typescript
if (targetRel === null || !/^(src|scripts)\/.+\.ts$/.test(targetRel)) {
    process.stderr.write(`loadedModulesProbe: refusing ${JSON.stringify(target)}: ...`);
    process.exit(3);
}
```

**Differences:**
- Never call `process.exit(0)` after the load. The process must end by itself within 30 s; a timeout is a failure (AC-32).
- Wrap `net.Server.prototype.listen` and `net.Socket.prototype.connect` to count calls.
- Print one result line. Exit 0 with no line is a failure.
- The entry list is computed (`src/main.ts`, `src/bot.ts`, every `package.json` script target, every top-level `scripts/*.ts`), and the run fails when it is empty or differs (AC-33).

**Order:** every script needs its inert guard before this exists. `scripts/recover-sell-ladys.ts:93` calls `main()` on import and sells on mainnet.

---

### Main guards in scripts

**Analog:** `scripts/check-recordings-compared.ts` lines 1377-1384.

```typescript
if (require.main === module) {
    try {
        process.exitCode = main(process.argv.slice(2));
    } catch (e) {
        console.error(`check-recordings-compared: crash: ...`);
        process.exitCode = 2;
    }
}
```

Scripts with no guard end in a bare call: `recover-sell-ladys.ts:93-96`, `db-init.ts:160-163`, `check-mythril-report.ts:89`, `deliberate-buy.ts` (last line), `preflight.ts` (last block), `pause.ts`, `resume.ts` and others. For each:
1. Export `main`.
2. Wrap the existing call and its `.catch` in the guard without changing them. Use `require.main === module` before the flip and `import.meta.main` after it.
3. Change fixtures that start a CLI by loading it so they call the exported `main`. Otherwise they pass with nothing run (RESEARCH Pitfall 4).

`preflight.ts` loads its modules in stages with `require('../src/…')` (lines 75-76, 93-94, 163-165, 197). Use `await import()` in the same places to keep that order.

### Script floors

Today every tool does this:

```typescript
import { assertNodeFloor } from './lib/nodeFloor';

assertNodeFloor('check-recordings-compared', { exitCode: 2 });

import * as fs from 'fs';
```

Under ESM the call runs after every import. Use a side-effect import instead, in the shape of `src/env/loadLegacyLogOrder.ts` (a module that exports nothing and acts on load). It takes the tool's name, refusal code and exit code from a small table, so each refusal line stays identical. Scripts listed in `ENV_ENTRIES` keep the env import first and the floor second, as `db-init.ts:28-36` does now; rule (a) of `entryEnvFirst.test.ts` requires it.

### Scripts that start ts-node by path

`scripts/deliberate-buy.ts`, in `main()`:

```typescript
const child = spawn(process.execPath, [tsNodeBin, mainEntry, '--deliberate-buy', '--chain', chain, ...], { cwd: root, stdio: 'inherit', windowsHide: true });
```

Drop `tsNodeBin` and keep the rest. Same edit at `db-upgrade.ts:151`, `check-real-db-migration.ts:1240` and `:1594` (also drop `--transpile-only`), `check-knownbug-flips.ts:268` and `revert-proof.ts:806`. `run-fork-suite.ts:93` already spawns plain `process.execPath`.

---

### `scripts/check-signing-census.ts`

Lines 364-369 take root files from `tsconfig.json`:

```typescript
const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, this.root, { allowJs: true });
const scripts: string[] = [];
walkSources(path.join(this.root, 'scripts'), scripts);
const names = new Set<string>(parsed.fileNames.map(posix));
for (const s of scripts) names.add(s);
```

With `test/` in the one tsconfig, keep only names under `src/` and `scripts/`. That is today's scope. Expected line: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17`. Line 170 (`import fsModule = require('fs')`) also has to go.

### `scripts/check-realpath-mocks.ts`

- The realpath project may now carry no alias. Remove `ETHERS_ALIAS_FIND` and `ETHERS_ALIAS_REPLACEMENT` (141-142) and make any `resolve.alias` a `config-alias` violation (about 652-659). Update the header rule (62-66) and the CI comment (`test.yml:54`).
- `ALLOWED_MODULES` (148-156): `telegram/sessions` and `telegram/events` become `telegram/sessions/index.js` and `telegram/events/index.js`, and the `./src/…` specifiers gain `.ts`. `loadAllowList` throws when one does not resolve.

---

### `test/rails/spawnRailedChild.ts`

**Remove the ts-node allowance.** Line 94 and lines 258-269:

```typescript
const ALLOWED_REQUIRES = Object.freeze(['ts-node/register', 'ts-node/register/transpile-only']);
...
if (a === '-r' || a === '--require') {
    const v = args[i + 1];
    if (v === undefined || !ALLOWED_REQUIRES.includes(v))
        refuse('require', `${a} ${JSON.stringify(v)} — only ${ALLOWED_REQUIRES.join(' / ')} may be required`);
```

After the change every `-r`, `--require`, `--import`, `--loader` and `--experimental-loader` is refused with the same `[limit: require]` label. `childRails.test.ts:139-163` checks refusals by label; add a case for the old `-r ts-node/register`.

**Keep:** the internal `NODE_OPTIONS --require <rails entry>` built last (365-377), `buildPlan`, and every other limit. The rails stay `.cjs`.

**Callers:** `spawnRailedChild('npx', ['ts-node', X, …])` and `[process.execPath, '-r', 'ts-node/register…', X]` both become `spawnRailedChild(process.execPath, [X, …])`. With no `npx` caller left, also decide whether `npx` stays in `[limit: command]` (line 245). Dropping it is the stricter choice.

**Per D-17 item 3:** `childProbe.cjs` and `ledgerPidReuseProbe.cjs` stay. Children that load `src/` or register ts-node become `.ts`.

Line 114 (`findRepoRoot(__dirname)`) becomes `import.meta.dirname`.

### Probes

- **`duplicateLoadProbe.cjs` to `.ts`.** Keep the result-line contract (header, 16-22), the fail-safe checks (50-53), `reportError` (70-76) and the junction clean-up with `unlinkSync` then `rmdirSync` (134-138). The junction points into `src/`, so never use a recursive delete there. Replace `Module._resolveFilename` (118-129) with a `module.registerHooks` resolve hook, and the `cache` mode (105-110) with a `?query` re-import. `singleton.test.ts:12-14` names the probe path and the result-line regex.
- **`moduleScopeDb.cjs` to `.ts`.** It registers ts-node today.
- **CommonJS rails from an ESM probe.** `tsProbe.ts:6-7` uses `require('../core.cjs') as {…}`. Use `createRequire(import.meta.url)('../core.cjs')`, as `chain.ts:244` does with a literal specifier. This also removes an inline disable comment.
- **`loadedModulesProbe.ts`.** It reads `require.cache` (53-65), which ESM does not fill. Record with `module.registerHooks({ load })`, registered before a dynamic import. Keep the JSON shape `{ loaded: [{ file, exports }] }`; `mainEntry.test.ts:71-82` reads it.
- **`notifierProdPathProbe.ts:35-60`.** `load(id, () => require(id))` becomes `await load(id, () => import(id))`, in the same order.

### `test/unit/rails/spawnSites.test.ts`

Three facts the new tests and probes run into:
- `COMPUTED_REQUIRE_FILES` (56-69) allows a computed `require()` only. A computed `import()` is always flagged (134-135). The converted probes and `importProbe.ts` need the same named allowance for `import()`, each with its reason. It replaces the `require` allowance for those files; it must not widen it to others (NAC-03).
- The entry for `duplicateLoadProbe.cjs` is keyed by path and checked to exist (line 188), so it changes with the rename.
- No file under `test/` may start a process except through `spawnRailedChild`, which runs only Node. **So a test can't run `git grep` or `git ls-files`.** AC-16 and AC-49 need a script that runs git (`check-recordings-compared.ts:134-162` is the pattern: fixed argument arrays, `GIT_*` dropped), started through `spawnRailedChild`, or a directory walk in the test.

---

### `test/realpath/harness/chain.ts` `installSeams()` (lines 259-309)

**Keep the shape:** attach, then prove, then throw an error containing `did not reach`. `harness.test.ts:454-458` matches that text.

| Step today | Change |
|---|---|
| 1. `FetchRequest !== ethersCjs.FetchRequest` throws (265-272) | Invert: the ESM and CommonJS classes must differ, and the Flashbots copy must equal the CommonJS one |
| 2. `registerGetUrl` on one copy, probed through `getUrlFunc` (275-282) | Do both for each copy |
| 3. `new ethers.WebSocketProvider('ws://127.0.0.1:1', 1)` (293) | Use the function form below |

Production builds the socket in a function (`src/utils/provider.ts:285-286`), and an ESM binding can't be swapped, so the probe must do the same:

```typescript
const live = createRequire(req.resolve('ethers'))('ws') as { WebSocket: new (u: string) => never };
const probe = new ethers.WebSocketProvider(() => new live.WebSocket('ws://127.0.0.1:1'), 1);
```

With `opts.wsExports` set, the probe must still build from the live `ws` module, or the self-test at `harness.test.ts:454` proves nothing. Keep the `SeamProbe` subclass, the error listener and the `finally` (288-302). Two more string-form sites: `harness.test.ts:468` and `:763`.

`test/realpath/triage/fixtures/launcherForwardSeam.cjs` installs its hooks on the CommonJS ethers and axios, and loads before the bot (header, 17-22; lines 75-94). Under ESM the bot uses the ESM ethers copy, so those hooks would miss its requests. It needs the two-copy change too. Check which axios build the ESM bot loads.

---

### `test/realpath/operator/ctrlCEntry.ts` (new)

**Location:** `test/realpath/operator/` already holds operator-only entries, and `knip.json` lists `test/realpath/operator/*.ts` as entries.

**Style:** `startupFailureChild.ts` lines 33-35 writes straight to fd 1, because a Windows pipe may not flush `process.stdout` before `process.exit`:

```typescript
function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}
```

**Content:** import only `src/twoStageShutdown.ts` and Node built-ins (AC-45, NAC-12). Use `graceMs: 8000`, a `say`-based logger, a cleanup that waits about 2 s and then calls `process.exit(0)`, a keep-alive timer, and print the PID at start. Start it through an npm script of the same form as `start`. If D-07 applies, start it by full `node.exe` path.

---

### Configs

**`tsconfig.json`:** use RESEARCH's block with target and lib `ES2022`. The `paths` entry for `ethers` is D-16: comment it with the reason and the removal point (Phase 29, DEPS-05), and add no other `paths` entry. Readers of this file: the census (358-364), `check-vi-mock-paths.ts:86-101`, `.dependency-cruiser.cjs:18`, `tsconfigCasing.test.ts`, `ethersV6ToolboxConfig.test.ts` (which reads `tsconfig.bot.json`, deleted here).

**`eslint.config.mjs`:** use RESEARCH's config. Today's lines 14-22 must not be copied:
- The `restrict-plus-operands` entry sets two options. ESLint replaces preset options instead of merging, so write out all of them (Correction to D-05).
- `no-unsafe-argument: 'warn'` goes, back to the preset's error.
- Each exception (OD-4 with D-09, OD-5, D-10) carries a written reason in a comment.

**`vitest.config.ts`:** delete the realpath `resolve.alias` block (48-50) and its comment (42-46), and the `path` import if unused. Every project already sets `extends: true`. The control project in `test/unit/rails/vitestEnvFile.test.ts` needs `extends: false` under Vitest 5. `scripts/vitest.in-memory-mutant.config.ts` and `test/rails/vitest.fork-rehearsal.config.ts` also need a look.

**`package.json`:** every `ts-node X` becomes `node X`, and `start` is `node src/main.ts`. Replace `build` with `typecheck`, calling `node node_modules/typescript7/bin/tsc` by path (never `npx tsc`). Name the new gates `check:*` like the rest. Leave `dependencies` alone (AC-60).

**`knip.json`:** probe and fixture entries are listed by name. Add new or renamed ones. `scripts/*.ts` and `test/rails/probes/*.{ts,cjs}` are already globs.

**`.gitignore`:** add `.vitest/`.

---

### `.github/workflows/test.yml`

**Step style:** a named step, a comment giving the requirement ID and what the gate proves, then one `npm run check:*` line (lines 40-45 are the shortest example). New blocking steps: import smoke, action pins. The lint report blocks only on a crash (AC-13).

| Lines | Change |
|---|---|
| 17, 22, 158-159, 172-173, 191-192, 197, 240-241, 248 | SHA pins with `# vX.Y.Z` |
| top level | `permissions: contents: read`; `detect-contract-changes` names `contents: read` and `pull-requests: read`, with the reason |
| 108-111 | One root check on TypeScript 7 by path, plus `tsc6` for AC-22. The `tsconfig.bot.json` step goes |
| 116-117 | `npx tsc` becomes the TypeScript 7 path |
| 125-127 | Unchanged: `contracts/` has its own compiler |
| 251-253, 283-284 | `node scripts/check-mythril-report.ts`; the root `npm ci` in this job was only for ts-node |
| 11-14, 54, 119-122, 142, 149 | Comments that state old facts |

Keep every job name: branch protection may refer to them.

---

### `.planning/phases/26-toolchain-esm/gate/wave-gate.sh`

Copy the Phase 25 script. Keep the outdir checks (65-78), `record` and `step` (89-99), the `verify-prod-untouched` wrapper (113), the clean-tree check (155-160) and the `GATE-RESULT.json` writer (162-197):

```bash
step() {
  local name="$1" log="$2"; shift 2
  "$@" > "$log" 2>&1
  local rc=$?
  record "$name" "$*" "$rc"
  if [ $rc -eq 0 ]; then echo "  ok   $name"; else echo "  FAIL $name (exit $rc; $log)"; tail -15 "$log"; fail=1; fi
  return $rc
}
```

**Change:**
- `DEFAULT_NODE_DIR` (33) is v22.16.0. Use `/c/Users/jackc/AppData/Local/nvm/v26.15.0`.
- Remove `TSN` (82) and run `node scripts/X.ts`. A gate that runs before the flip still needs ts-node, so either keep a switch or write the script for the state it first runs in.
- The type-check loop (107-109): `node_modules/typescript7/bin/tsc` on the root and dashboard, `tsc6` on the root.
- Add the import smoke, the pin check and the lint report.
- The wave names in the usage text and the `case` (31, 68) follow the planner's split.

The `node -e` blocks use `require`. `node -e` in a `"type": "module"` package may treat its input as ESM, so run them once after the flip before relying on them.

Commit each result as `gate/W<n>-GATE-RESULT.json`, as Phase 25 did.

---

### Decision cards

**Analog:** `.planning/audit/decisions/OD-13.json` (commit `1f099353`). Keys in order: `id`, `title`, `area`, `capital`, `status`, `options[{id,name,behavior_impact,risk}]`, `keep_current_option_id`, `recommendation`, `default`, `behavior_impact`, `findings`, `decided`, `needed_by`.

Do not hand-write `decided`. `.planning/audit/tools/set-ruling.ts` takes the ruling text from the CONTEXT file and stores its hash. Steps:
1. Write the card without a ruling.
2. Add its entry to `.planning/audit/inputs/phase24-ruling-map.json` (Phase 25 did the same, for example `"OD-78": ["D-14"]`) and extend that file's `source` text.
3. Run `set-ruling.ts --card OD-23 --options <id> --ruling-ids D-03 --ruling-ref .planning/phases/26-toolchain-esm/26-CONTEXT.md --date <date>`.

A ruling ID is read from the file named by `--ruling-ref`, so Phase 26's D-14 is not confused with Phase 25's. Cards: OD-23 from D-03, OD-4 from D-09 plus the SPEC, the D-10 exception from D-10. OD-5 is ruled in the SPEC, and 26-CONTEXT has no `D-xx` paragraph of its own for it; check what the tool accepts before planning that card. Update the ROADMAP Operator Decision Index rows (682, 683, 701) in the same commit, as `1f099353` did.

### `.planning` tools

`.planning/audit/tools/*.ts` (14) become ESM with the root `type`, so they need the codemod, `import type` and the floor change. The four orchestrator helpers use plain `require` and `__dirname` (`build-prompt.js` in Phases 23 and 24, `timing-report.js`, `build-card.js`). Renaming to `.cjs` needs no code change and has a precedent in `gate/write-gate-result.cjs`. `orchestrator/gap-mkcard.sh:11` calls `build-card.js` by name and changes with it.

## Shared Patterns

### A new `scripts/*.ts` file
**Apply to:** `check-action-pins`, `import-smoke`, `vitest-count-diff`, `lint-report`
1. A header with the plan and requirement ID, what it reads, the rule, usage and exit codes (`check-recordings-compared.ts:1-68`).
2. The side-effect floor import first.
3. Exported pure functions, then `main(argv): number`, then the main guard.
4. An entry with a reason in `ENV_FREE_SCRIPTS` (`test/unit/env/entryEnvFirst.test.ts:50-75`). Rule (c) fails without it.
5. It becomes a smoke entry itself, so importing it must do nothing.

### Gate exit codes
**Source:** `check-vi-mock-paths.ts:280-297`, `check-recordings-compared.ts:66-68`
0 pass, 1 violation, 2 usage error or a scan that checked nothing. An empty scan is never a pass.

### Testing a gate
**Source:** `test/unit/recordingsComparedGate.test.ts:49-68`
Run the real script as a railed child and name every case:

```typescript
const result = spawnRailedChild(process.execPath, ['scripts/<gate>.ts', '--self-test'], { timeoutMs: CHILD_TIMEOUT_MS });
expect(result.status, output).toBe(0);
for (const name of CASES) expect(result.stdout, `case ${name}\n${output}`).toMatch(new RegExp(`^ok   case:${escape(name)}: `, 'm'));
```

Exported pure functions, such as the floor, can be imported and tested directly.

### No source text in tests
**Source:** `test/unit/sourceTextGate.test.ts:6-34`
A test may not read a named file under top-level `src/` or `scripts/` as text. Find modules by what they export, with `test/helpers/sourceGraph.ts` (`loadRepoModules`, `moduleExporting`), or run them. Config files at the root (`package.json`, `tsconfig.json`, `eslint.config.mjs`) may be read.

### Run-first code
**Source:** `src/env/loadLegacyLogOrder.ts`, `src/guards/directEntry.ts:49`
ESM hoists imports, so anything that must run first is its own module, imported for its side effect. Never put a call between imports.

### Commits
Mock and source specifiers for `telegram/sessions` and `telegram/events` change in one commit, or the real client loads. No toolchain commit has a `behavior:` subject; operator-ruled finding fixes use `behavior(26-findings)` after the final gate (D-11).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `dashboard/src/vite-env.d.ts` | config (types) | none | No ambient type file exists. Content is one line: `/// <reference types="vite/client" />` |
| The specifier codemod | one-off tool | transform | None in the repo. Use RESEARCH "`.ts` specifiers" and its by-hand list |

## Metadata

**Analog search scope:** `src/`, `scripts/`, `test/`, `contracts/scripts/`, `.github/`, `.planning/audit/`, `.planning/phases/23..25` gate and orchestrator folders. `data/` and the real `.env` were not read, and nothing was run from `scripts/`.
**Path check:** paths come from `git ls-files` listings; new files are marked new.
**Pattern extraction date:** 2026-12-14
