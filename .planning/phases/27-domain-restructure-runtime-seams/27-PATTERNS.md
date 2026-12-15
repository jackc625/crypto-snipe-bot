# Phase 27: Domain Restructure & Runtime Seams - Pattern Map

**Mapped:** 2026-12-15
**Files analyzed:** 24 new or changed seam files (pure moves need no analog)
**Analogs found:** 22 / 24

All analog paths below are git-tracked source (checked with `git ls-files`). Line numbers are at `c76f9105`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `scripts/move-module.ts` (codemod) | utility (gate tool) | file-I/O, transform | `scripts/check-vi-mock-paths.ts` (resolver + literal finder) | role-match |
| `scripts/check-restructure-commit.ts` (pure-move + split + D-04 await count) | gate script | batch (git read + AST) | `scripts/check-commit-taxonomy.ts` (per-commit git judge) + `scripts/check-signing-census.ts` (AST, self-test) | exact (combined) |
| `scripts/check-sizes.ts` | gate script | batch (AST scan) | `scripts/check-vi-mock-paths.ts` (main/exit codes/empty refusal) | exact |
| `scripts/check-deps.ts` (depcruise wrapper) | gate script | request-response (child process + JSON) | `scripts/check-vi-mock-paths.ts` main(); `scripts/check-empty-files-selftest.ts` (spawn) | role-match |
| Self-tests of the four scripts + unit wrappers | test | batch | `scripts/check-empty-files-selftest.ts` + `test/unit/checkEmptyFiles.test.ts` | exact |
| `test/unit/envBan.test.ts` (AC-26) | test (AST ban) | batch | `test/unit/codeQuality.test.ts`, `test/unit/ethersV5PatternsAbsent.test.ts`, census AST | exact |
| `test/unit/timerBan.test.ts` (AC-40 + AC-36) | test (AST ban, type-aware) | batch | same + `scripts/check-signing-census.ts:372` `ts.createProgram` | exact |
| `test/unit/domainLayout.test.ts` (AC-1/2) | test | batch (dir walk) | `test/unit/codeQuality.test.ts` `collectTsFiles` | exact |
| `src/infra/db/connection.ts` (`initDb`, `requireDb`) | service (state module) | CRUD | `src/utils/db.ts:13-57` (today's import-time open) | exact (source being refactored) |
| `src/infra/db/*` statement stand-ins (74) | model/delegate | CRUD | `src/utils/db.ts` statement exports | exact |
| `NotInitializedError` / `AlreadyInitializedError` | utility (errors) | — | `src/utils/processLock.ts:82-90` `ProcessLockError` | exact |
| `src/infra/logger.ts` (`initLogger`, deferred root) | service | event-driven (stream) | `src/utils/logger.ts` (all 10 lines) | exact (source) |
| `src/exit/config.ts` `exitConfig` stand-in | config | transform | `src/exitEngine.ts:257` `buildExitConfig()` | exact (source) |
| `src/config/schema.ts` + `src/config/schema/*.ts` (zod parts) | config | transform/validation | `src/utils/envNumber.ts` spec tables + `src/config.ts:12` `REQUIRED_ENV_VARS` | role-match |
| `src/config/errors.ts` (message builders) | utility | transform | `src/utils/envNumber.ts:790-803` `EnvRuleError`, `:854-877` `EnvNumberError` | exact |
| `src/infra/timers.ts` (disposables registry, shutdown backstop) | service | event-driven | `src/twoStageShutdown.ts:96-118` (grace timer) + `src/guards/singleton.ts:24-43` (globalThis registry idiom) | partial |
| In-flight guards (MEV health, wallet check, dashboard broadcast, WS health) | service loop | event-driven | `src/exitEngine.ts:2178-2231` `pollTick` (D-33) | exact |
| Lock tokens in `nonceAuthority` / `exitManager` (D-03) | service | request-response | `src/utils/nonceAuthority.ts:156-169` `NonceLockTicket` | exact |
| `test/rails/initSetup.ts` + `initForTest()` (D-09, D-14) | test setup | event-driven (hooks) | `vitest.config.ts` setupFiles; `test/realpath/harness/world.ts:350-389` `loadGraph` | role-match |
| `test/realpath/harness/world.ts` (init after re-import, `requireDb()`) | test harness | — | itself, lines 365-389 | exact |
| `.planning/audit/decisions/OD-12.json`, `OD-80.json` (poll-overlap), `OD-63.json` update, D-13 finding cards | config (record) | — | `.planning/audit/decisions/OD-9.json` (decided shape), `OD-63.json` (open shape) | exact |
| `.dependency-cruiser.cjs` (matrix rules) | config | — | itself (one rule today) | exact |
| `.github/workflows/test.yml` (3 new steps) | config (CI) | — | `test.yml:58-63` vi.mock step, `:76-89` census step | exact |
| `package.json` (`start`, `check:sizes`, `check:deps`, `check:restructure`, zod) | config | — | `package.json:12, 28-35` | exact |
| `src/app/main.ts` entry | controller | request-response | `src/main.ts` (MOVE + REFACTOR) | source |

## Pattern Assignments

### `scripts/check-sizes.ts`, `scripts/check-deps.ts`, `scripts/check-restructure-commit.ts`, `scripts/move-module.ts` (gate scripts)

**Analog:** `scripts/check-vi-mock-paths.ts` (296 lines)

**Header convention** (lines 1-44): a long comment block naming the requirement IDs, `Usage:`, `How it decides:`, and a `Behavior:` table of exit codes (0 pass, 1 violation, 2 bad args / empty scan). Copy that block layout.

**Imports** (lines 46-50):
```typescript
import './lib/requireNodeFloor.ts';
import * as fs from 'fs';
import * as path from 'path';
import { createRequire, isBuiltin } from 'module';
import * as ts from 'typescript';   // the TS 6 alias; TS 7 has no stable JS API (Phase 26 TOOL-F1)
```

**Reusable exports to import, not rewrite** (lines 83, 123, 152-199): `loadResolverOptions()`, `resolveSpecifier(specifier, containingFile, options)`, `collectViBindings`, `mockMethodOf`, `literalSpecifier`, `collectSourceFiles(root)` (line 250). The codemod and the pure-move check resolve literals through `resolveSpecifier` so they agree with `check:vi-mock`.

**main / empty-scan refusal / exit codes** (lines 277-296):
```typescript
function main(): void {
    try {
        const root = parseRoot(process.argv.slice(2));
        const files = collectSourceFiles(root);
        if (files.length === 0) throw new Error(`no .ts, .mts or .cts files under ${root}`);
        const { violations, callsChecked } = scan(files);
        if (callsChecked === 0) throw new Error(`no vi.mock-family call found under ${root}; the scan checked nothing`);
        for (const v of violations) { /* rel:line message */ }
        console.log(`check-vi-mock-paths: ${callsChecked} mock calls checked in ${files.length} files, ${violations.length} violations`);
        process.exit(violations.length === 0 ? 0 : 1);
    } catch (e) {
        console.error(`check-vi-mock-paths: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(2);
    }
}

if (import.meta.main) main();
```
`check-deps.ts` applies the same refusal to depcruise's `summary.totalCruised === 0` (RESEARCH Pattern 7: depcruise itself exits 0 on zero modules). The bin is `node_modules/dependency-cruiser/bin/dependency-cruiser.mjs`.

**Arg parsing with a usage error class** (`scripts/check-signing-census.ts:171-184`):
```typescript
class UsageError extends Error {}
const GATE_FLAGS = ['self-test', 'print', 'check-floor-history'] as const;
function parseGateArgs(argv: string[]): GateMode {
    const usage = 'usage: check-signing-census.ts [--self-test | --print | --check-floor-history]';
    if (argv.length === 0) return 'gate';
    if (argv.length > 1) throw new UsageError(`${usage} (one flag at most, got ${argv.length} arguments)`);
    ...
}
```
Use for `check-sizes.ts --files | --functions` and `check-restructure-commit.ts --rev <sha> | --range <a>..<b> | --break-up <file>#<fn>`.

**Type-aware program** (census line 372): `this.program = ts.createProgram({ rootNames: this.rootNames, options });` Needed only where type info matters (D-04 await count does not; AC-36's "callback returns a Promise" does).

**Hard-coded src path to update on move** (census line 311): `const LOCK_MODULE_REL = 'src/utils/nonceAuthority.ts';` (also `check-realpath-mocks.ts:163-166`, `test/rails/probes/importProbe.ts:62`). The codemod must rewrite these literals.

### `scripts/check-restructure-commit.ts` (git side)

**Analog:** `scripts/check-commit-taxonomy.ts` (1633 lines)
- Header lines 1-40: rule statement per commit, judged on the commit's own tree, not HEAD's.
- Commit listing (line 357): `gitText(root, ['rev-list', '--no-merges', '--reverse', '--topo-order', \`${first}..HEAD\`], env)`; reuse `gitText`/`shaList` style for `--range`.
- Decision-card existence check reads `DECISIONS_DIR = '.planning/audit/decisions/'` (line 97). The new script does not judge `behavior:`; it judges `move(27-NN):` / `split(27-NN):` subjects only (RESEARCH Pattern 1, A7).
- `main(argv)` returns the exit code (line 1617).

### Self-tests for the gate scripts

**Analog:** `scripts/check-empty-files-selftest.ts` + `test/unit/checkEmptyFiles.test.ts`
- Self-test builds throwaway git repos under OS temp (selftest lines 6-14, 21-28), prints `PASS (<letter>)` / `FAIL (<letter>)` then `SELFTEST PASS`.
- **Constraint:** git may only be spawned from `scripts/` (`test/unit/rails/spawnSites.test.ts`), so the unit test runs the self-test as a railed child:
```typescript
import { spawnRailedChild } from '../rails/spawnRailedChild.ts';
const result = spawnRailedChild(process.execPath, ['scripts/check-empty-files-selftest.ts'], { timeoutMs: CHILD_TIMEOUT_MS });
expect(result.status, output).toBe(0);
expect(result.stdout, output).toMatch(/^SELFTEST PASS$/m);
```
- Alternative in-file shape: census `--self-test` flag with `writeFixture(files)` / `gateOnRoot(root)` (census lines 2844, 2880). Size fixtures: 400/401, 120/121, blank line in template, JSDoc, IIFE, nested.

### D-12 AST ban tests (`envBan`, `timerBan`, async-interval ban)

**Analogs:** `test/unit/codeQuality.test.ts` (whole-`src/` walk), `test/unit/ethersV5PatternsAbsent.test.ts` (non-empty guard), census AST parsing.

**Directory walk** (`ethersV5PatternsAbsent.test.ts` lines 9-28):
```typescript
const ROOT = join(import.meta.dirname, '..', '..');
function collectTsFiles(dir: string): string[] { /* readdirSync + statSync recursion, .ts only */ }
const SRC_FILES = [...collectTsFiles(join(ROOT, 'src')), ...];
```
**Violation reporting** (lines 79-93): collect `${filePath}:${idx + 1}: ${line.trim()}`, then `expect(violations, \`Found ...:\n${violations.join('\n')}\`).toHaveLength(0);`
**Non-empty-scan guard** (lines 96-98):
```typescript
it('scans at least 5 source files (sanity check that glob worked)', () => {
    expect(SRC_FILES.length).toBeGreaterThanOrEqual(5);
});
```
Raise the floor to the live count (92 files today) and also assert a non-zero count of nodes visited.
**Differences:** replace regex with `ts.createSourceFile` traversal (comments and strings ignored). Allowed locations are identified by directory (`src/config/`) or exported symbol, never by a named file read (AC-37 gate accepts a directory walk, as for these two precedents). The env ban must flag a bare `process.env` (default parameters in `envNumber.ts`), not only `process.env.X`. The timer ban covers `globalThis.setTimeout`, aliases, `timers/promises`, `setImmediate`. The AC-36 ban needs a type checker (`ts.createProgram`) to flag `() => void asyncFn()` and named references (`provider.ts:866` form; RESEARCH Pitfall 16).

### `src/infra/db/connection.ts` + statement stand-ins (D-08, D-16)

**Analog (source being refactored):** `src/utils/db.ts:13-57`
```typescript
const vitest = !!process.env.VITEST;
const repoRoot = findRepoRoot(import.meta.filename);
const DB_PATH = resolveDbPath(process.env.DB_PATH, repoRoot, { vitest });
if (vitest) {
    assertNotProdDbUnderVitest(DB_PATH, repoRoot);
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
}
const db = openGuardedDb(DB_PATH, { vitest, current: CURRENT_SCHEMA_VERSION, legacyCwd: process.cwd() });
const creatingTestDb = vitest && (db.pragma('user_version', { simple: true }) as number) === 0;
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('busy_timeout = 5000');
if (creatingTestDb) { migrateSchema(db); runLegacyDataUpgrade(db, process.cwd()); }
```
Move this sequence, in this order, into `initDb({ path, vitest })`, with `process.env` reads replaced by config accessors (AC-26). Keep the long comments verbatim. Guard shape per RESEARCH Pattern 5a (`let conn = null`, `requireDb()`).

**Named error idiom** (`src/utils/processLock.ts:80-90`):
```typescript
export type ProcessLockErrorCode = 'PROCESS_LOCK_HELD' | 'PROCESS_LOCK_MECHANISM' | 'DB_OPEN_ELSEWHERE';
export class ProcessLockError extends Error {
    readonly code: ProcessLockErrorCode;
    constructor(code: ProcessLockErrorCode, message: string, cause?: unknown) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'ProcessLockError';
        this.code = code;
    }
}
```
Use for `NotInitializedError` / `AlreadyInitializedError` with `readonly code` (e.g. `'NOT_INITIALIZED' | 'ALREADY_INITIALIZED'`) and the module name in the message.

**Call sites that change (D-16 only):** `src/api/routes/controls.ts` (imports `db`), `test/realpath/harness/world.ts:383` (`const db = dbModule.db;`), and the three migration tests. Everything else keeps `stmt.get()/run()/all()` via the stand-ins.

**Capture ordering (Pitfall 13):** `world.ts:383-387` calls `installDbCapture(db, st.timeline)` after the DB module loads; statements must be prepared on the captured connection, so `initDb` runs before capture or capture wraps `prepare` first.

### `src/infra/logger.ts` (D-15 deferred root)

**Analog (source):** `src/utils/logger.ts` (entire file)
```typescript
import pino from 'pino';
export const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    base: undefined,
});
```
Keep `timestamp` and `base` options exactly. Root created with a forwarding stream object (no exit listener), `initLogger({ level })` sets `root.level` and connects `pino.destination(1)`. The `process.env.LOG_LEVEL` read moves to config; per-entry hold-back stays (OD-10 is Phase 29). No other analog exists; re-probe per D-15 before committing.

### `src/config/*` (zod schema split across files, D-05 to D-07)

**Analog for message text (D-06):** `src/utils/envNumber.ts:854-877`
```typescript
export class EnvNumberError extends Error {
    readonly code = 'ENV_NUMBER_INVALID' as const;
    ...
    constructor(key: string, value: string, spec: EnvNumberSpec, defaultShown: number | null) {
        const kind = spec.integer ? 'integer' : 'number';
        const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
        const decimals = spec.maxDecimals !== undefined && !spec.integer ? `, at most ${spec.maxDecimals} decimals` : '';
        const def = defaultShown !== null ? String(defaultShown) : (spec.unsetText ?? 'none');
        super(`${key} (set to ${value}) is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero}${decimals} (${spec.unit}); leave it empty to use the default ${def}`);
```
and `:790-803` `EnvRuleError` (joins `problems[].message` with `'; '`), plus `envRuleProblems` messages at `:812-833` (`${rule.key} is required: ${allowedText}` / `${rule.key} (set to ${raw}) is not valid: ${allowedText}`). The zod per-field `error` functions call shared builders that produce these strings exactly.

**Parsing rules to carry** (`envNumber.ts:880-897`): `INTEGER_RE`, `DECIMAL_RE`, `maxDecimals`, `Number.isSafeInteger`, `allowZero`, range; `isUnset = raw === undefined || raw.trim() === ''` (D-19 blank = default; do not use bare `z.coerce.number()`).

**Per-call accessor analog:** `readEnvNumber(key, env = process.env, specs = ENV_NUMBER_SPECS)` (`envNumber.ts:901`). The `process.env` default parameter only lives under `src/config/` after the change.

**File split:** `REQUIRED_ENV_VARS` (`src/config.ts:12`, 424 lines) is one statement, so schema parts go per area in `src/config/schema/*.ts` and merge in `src/config/schema.ts`, each file under 400 lines. `ENV_NUMBER_SPECS` (314) and `CHAIN_ENV_NUMBER_SPECS` (216) fit one file each. Sync tests `test/unit/envExampleSpecs.test.ts` and `test/unit/envExampleReadSync.test.ts` read the merged schema.

### `src/infra/timers.ts` (disposables registry, D-17 backstop)

**Backstop source:** `src/twoStageShutdown.ts:96-107`
```typescript
function begin(b: ShutdownBegin): void {
    shuttingDown = true;
    // Arm the SINGLE force-exit timer FIRST, BEFORE running cleanup ...
    const graceTimer = setTimeout(() => {
        shutdownLog.error({ graceMs }, 'Grace timeout elapsed — forcing exit');
        process.exit(1);
    }, graceMs);
    if (graceTimer.unref) graceTimer.unref();
```
This becomes `timers.backstop('shutdown.grace', graceMs, fn)`: registered by name, unref'd, never disposed before `closeDb`, excluded by name from `liveCount()` and the AC-41 check.

**globalThis lookup idiom:** `src/guards/singleton.ts:24-43` (`Symbol.for` key on `globalThis`). For the registry, resolve `globalThis.setTimeout`/`setInterval`/`setImmediate` at each call (never captured at import) so fake timers installed later still intercept (Pitfall 12). Keep each handle's `.unref()` behaviour. `disposeAll()` marks closed; a later request is logged and not started (AC-42).

### In-flight guards (AC-33 to AC-35, D-18)

**Analog:** `src/exitEngine.ts:2178-2231` `pollTick` (D-33 / OD-38)
```typescript
let inFlight = false;
return async () => {
    if (inFlight) {
        ctx.log.debug(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), op: 'exit.poll.skipped-in-flight' },
            'Exit poll tick skipped: the previous cycle is still running',
        );
        return;
    }
    inFlight = true;
    try {
        ...
    } catch (e) {
        ctx.log.error({ err: e, token: tokenAddress }, 'Exit engine poll error');
    } finally {
        inFlight = false;
    }
};
```
Second analog: `src/bot.ts` `createHttpPoller` `polling` flag released in `finally` (around lines 3895-3901) and `setInterval(() => void tick(gen), 2000)` at line 3919. Apply to `bot.ts:4478` (MEV health), `bot.ts:4517` (wallet check), `api/server.ts:189` (broadcast), `provider.ts:866` (WS health). Each lands in a `behavior:` commit citing the poll-overlap card; op names follow `<area>.<loop>.skipped-in-flight` at debug.

### Lock tokens (D-03)

**Analog:** `src/utils/nonceAuthority.ts:156-169` `NonceLockTicket` (readonly interface passed through options). Current signatures to change:
- `nonceAuthority.ts:913` `export async function withNonceLock<T>(chain: string, walletAddress: string, op: () => Promise<T>, opts: NonceLockOptions = {}): Promise<T>`
- `exitManager.ts:69-74` `tryAcquireSellLock(...): boolean` (callers use `if (!tryAcquireSellLock(...))`, so a `SellLockHeld | null` return keeps them compiling)
- `exitManager.ts:45` `SellLockRelease = 'released' | 'handed-off' | 'upgrade-cancelled'` (hand-off passes the token)
Brand shape per RESEARCH Pattern 8. Own refactor commit before the first break-up; census floor stays ≥ 17.

### `test/rails/initSetup.ts`, `initForTest()`, `world.ts` (D-09, D-14)

**Setup registration analog:** `vitest.config.ts` lines 21, 33, 50: `setupFiles: ['test/rails/setup.cjs']` (unit, integration), `['test/rails/setup.cjs', 'test/realpath/harness/setup.ts']` (realpath). Append `test/rails/initSetup.ts` after `setup.cjs` for unit and integration only; the realpath project leaves init to `loadGraph`.

**Harness re-import analog:** `test/realpath/harness/world.ts:365-389`
```typescript
vi.resetModules();
process.env.DB_PATH = file ?? ':memory:';
const dbModule = await import('../../../src/utils/db.ts');
...
const bot = await import('../../../src/bot.ts');
const telegramListener = await import('../../../src/telegramListener.ts');
const db = dbModule.db;
installDbCapture(db, st.timeline);
```
Insert the init sequence after the dynamic imports and before `installDbCapture`, replace `dbModule.db` with `requireDb()`. Setup hook shape per RESEARCH "D-09 shared init setup" (dynamic import inside `beforeAll`, `'initDb' in mod` / `vi.isMockFunction` skip, `OPT_OUT` keyed by `suite.filepath`). `initForTest()` is exported from the same setup module and is the one line added to the 37 `resetModules` files, in its own test-harness commit.

### Decision cards (`OD-12.json`, `OD-80.json` poll-overlap, `OD-63.json` decided, D-13 finding cards)

**Analog (decided shape):** `.planning/audit/decisions/OD-9.json`
```json
{
  "area": "ANTIRUG",
  "status": "decided",
  "keep_current_option_id": "keep-current",
  "decided": {
    "date": "2026-11-13",
    "ruling": "<verbatim ruling text>",
    "ruling_ids": ["D-53"],
    "ruling_sha256": "<sha256 of ruling>",
    "option_ids": ["delete-after-audit"],
    "ruling_ref": ".planning/phases/24-capital-safety-fixes/24-CONTEXT.md"
  },
  "id": "OD-9", "title": "...", "capital": false,
  "options": [{ "id": "keep-current", "name": "...", "behavior_impact": "none", "risk": "..." }, ...],
  "recommendation": "...", "default": "...", "behavior_impact": "...",
  "findings": ["AUD-ANTIRUG-014"], "needed_by": "..."
}
```
**OD-63 today** is `"status": "open", "decided": null` with options `keep-current` / `typed-schema`; flip to decided with `option_ids: ["typed-schema"]`, `ruling_ref` = `27-SPEC.md` (OD-12 likewise) or `27-CONTEXT.md`. Verify OD-80 is free (highest is OD-79; check `proposed/`). Cards must be committed before any `behavior:` commit cites them (`check-commit-taxonomy.ts:97`). Recompute `ruling_sha256` the way existing cards do (check the register tool before hand-writing).

### `.dependency-cruiser.cjs`

**Analog:** itself (21 lines). Keep header comment style, the `no-circular` rule and `options` block:
```javascript
options: {
    doNotFollow: { path: 'node_modules' },
    includeOnly: '^(src|scripts)/',
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    exclude: { path: '\\.d\\.ts$' },
},
```
Each new rule gets `name`, `severity: 'error'`, `comment` citing the AC/rule ID (R-SIGN, R-PRIVATE-SNIPE, R-API-LEAF, steps-fence). Rule shapes: RESEARCH Pattern 7.

### `.github/workflows/test.yml` (size-files, size-functions, deps steps)

**Analog:** `test.yml:58-63`
```yaml
      - name: vi.mock specifier gate (SAFE-06)
        # SAFE-06: <what it proves, what fails it, what it excludes>
        run: npm run check:vi-mock
```
Add named steps with the requirement IDs (STRUCT-02, STRUCT-06, STRUCT-05) and a rationale comment, placed with the other gates (after `check:census`, before `check:commits` or after it). `check:pins` (line 44) refuses unpinned actions; no new action is needed. The function-size step lands only from the end of the decomposition wave; the file-size step after the statement blockers.

### `package.json`

**Analog:** lines 12, 28-35 (`"start": "node src/main.ts"`, `"check:vi-mock": "node scripts/check-vi-mock-paths.ts"`, `"check:cycles": "depcruise --config .dependency-cruiser.cjs src scripts"`). New: `check:sizes`, `check:deps`, `check:restructure`; `start` → `node src/app/main.ts`; `zod` `4.6.7` exact in `dependencies`.

## Shared Patterns

### Gate script contract
**Source:** `scripts/check-vi-mock-paths.ts:277-296`, `scripts/check-signing-census.ts:171-184`
**Apply to:** all four new scripts. `import './lib/requireNodeFloor.ts'` first; `import * as ts from 'typescript'`; exit 0/1/2; refuse an empty scan with exit 2; one summary line `<script>: N checked, M violations`; `if (import.meta.main) main();` so helpers can be imported by tests.

### Named errors
**Source:** `src/utils/processLock.ts:82-90`
**Apply to:** init guards (AC-23/24), config refusals. `readonly code` union + `this.name`.

### Skip-while-in-flight
**Source:** `src/exitEngine.ts:2194-2229`
**Apply to:** all four guarded loops, and as the shape the AC-36 ban recognises.

### Whole-tree scan with a non-empty guard
**Source:** `test/unit/ethersV5PatternsAbsent.test.ts:9-28, 96-98`
**Apply to:** every D-12 ban test and `domainLayout.test.ts`.

### git only from scripts/
**Source:** `test/unit/checkEmptyFiles.test.ts:8-9, 24`
**Apply to:** any test of `check-restructure-commit.ts` (railed child via `spawnRailedChild`).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `src/infra/logger.ts` deferred-root stream | service | event-driven | No forwarding-stream pino setup exists; use RESEARCH Pattern 5c and re-probe |
| zod schema field builders | config | validation | zod is not used in `src/` yet; only the message text and spec data have analogs (above) |

## Metadata

**Analog search scope:** `scripts/check-*.ts`, `scripts/lib/`, `test/unit/`, `test/realpath/harness/`, `src/utils/`, `src/guards/`, `src/exitEngine.ts`, `src/bot.ts`, `src/twoStageShutdown.ts`, `.planning/audit/decisions/`, `.dependency-cruiser.cjs`, `.github/workflows/test.yml`, `vitest.config.ts`, `package.json`
**Files scanned:** 22
**Pattern extraction date:** 2026-12-15
