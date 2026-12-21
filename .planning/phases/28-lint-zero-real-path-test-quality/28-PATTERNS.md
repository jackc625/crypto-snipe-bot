# Phase 28: Lint-Zero & Real-Path Test Quality - Pattern Map

**Mapped:** 2026-12-21
**Files analyzed:** 17 entries (new and changed files, plus 4 test-rewrite kinds covering the 81 Table B files)
**Analogs found:** 16 / 17 (the Stryker config has no in-repo analog; RESEARCH Pattern 5 is the source)

All analog paths are git-tracked source. No mirror paths.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/infra/contractRead.ts` (new) | service (infra) | request-response + alert side effect | `src/exit/positionMemory.ts` (read + alert-once), `src/infra/escalate.ts` (log + unawaited alert) | role-match |
| `src/infra/abis.ts` (modify: `as const`, `tuple(` to `(`, abitype `Register`) | config (types) | transform | `src/safety/honeypot/abi.ts` (already `as const`) | exact |
| `src/safety/honeypot/abi.ts` / `checkerContract.ts` (Interface becomes `CheckedInterface`) | service | request-response | same files | exact |
| `scripts/check-fakes.ts` (or `check-realpath-mocks.ts` generalized) | gate script | batch (AST scan) | `scripts/check-realpath-mocks.ts` | exact |
| `scripts/check-type-coverage.ts` + floors JSON | gate script | batch (spawn + JSON judge) | `scripts/lint-report.ts` (spawn tool, read JSON, fail on empty folder) | role-match |
| `scripts/check-coverage-floors.ts` + floors JSON + unreachable list | gate script | batch (file-I/O, JSON) | `scripts/lint-report.ts` + `scripts/signing-census-exceptions.json` (stored floor) | role-match |
| `lefthook.yml` (new) | config | event-driven (git hook) | `scripts/check-empty-files.sh` (the hook it wraps), `package.json` `format:check` globs, `eslint.config.mjs` `files` | partial |
| `.github/workflows/test.yml` (5 blocking steps, coverage blobs) | config (CI) | batch | existing steps in the same file (lines 39-75, 178-186) | exact |
| `eslint.config.mjs` (number exception, D-11 exceptions) | config | — | same file lines 39-56 (`restrict-plus-operands` all options written out) | exact |
| `vitest.config.ts` (drop global thresholds; coverage for realpath) | config | — | same file lines 81-94 | exact |
| `tsconfig.json`, `dashboard/tsconfig.json` (`noUncheckedIndexedAccess`) | config | — | — (one flag, own commit, AC-12) | n/a |
| Property tests (`test/unit/...property.test.ts`, realpath ones) | test | transform / concurrency | `test/unit/minOut.test.ts` (pure), `test/realpath/nonceLock.test.ts` (real lock) | role-match |
| `test/unit/infra/contractRead.test.ts` (new) | test (pure) | request-response | `test/unit/minOut.test.ts` | role-match |
| `test/realpath/contractResult.test.ts` (new, AC-10) | test (real path) | request-response | `test/realpath/amountReaders.test.ts` (`sc.node.setRead` + `encodeResult`) | exact |
| `.planning/audit/tools/lib.ts` + `PROTOCOL.md` (D-21) | utility (register tool) | config list | `lib.ts:86-99` + PROTOCOL.md section 12 (Phase 27, D-49) | exact |
| Dashboard render tests (D-20, replace 3 files) + `test/unit/sourceTextGate.test.ts` ALLOW_LIST | test | event-driven (UI) | none for rendering; `sourceTextGate.test.ts:105-111` for the allow-list removal | no analog (render) |
| `.planning/phases/28-.../stryker/` (config, run script, reports) | config | batch | none in repo (RESEARCH Pattern 5) | no analog |
| 81 Table B test files (4 kinds, below) | test | mixed | see "Test rewrite kinds" | exact per kind |

## Pattern Assignments

### `src/infra/contractRead.ts` (service, request-response + alert)

**Analog A:** `src/exit/positionMemory.ts` lines 52-102 (the D-05 alert-once pattern the CONTEXT names).

Module state + key + reset on good read (lines 58, 85-88, 95-101):
```ts
/** Positions whose decimals read failure has been alerted (once per streak of failures). */
const positionDecimalsAlerted = new Set<string>();
...
        positionDecimals.set(key, decimals);
        positionDecimalsAlerted.delete(key);      // good answer re-arms the alert
        return decimals;
    } catch (err) {
        ctx.log.error({ err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.dust.decimals-unknown' }, '...');
        if (!positionDecimalsAlerted.has(key)) {
            positionDecimalsAlerted.add(key);
            alertNoWait(ctx, `*[EXIT]* \`${tokenAddress}\` (...): ...`);
        }
        return null;
```
Apply: key = `${chain}:${address.toLowerCase()}:${fn}`; every bad read logs; alert only when role is `held | buying | shared` (D-06); `candidate` logs only; `optional` neither alerts nor treats an empty answer as bad. Rethrow the same error so the caller's existing catch stays the failed-read path (RESEARCH system flow). The two hand-written range checks at lines 85 and 120 (`decimals < 0 || decimals > 255`) stay as they are (D-11) and become typed through the helper.

Test seam: put a `_reset...ForTesting()` beside the Set, as `src/exit/positionMemory.ts:180` `_resetRoutinePauseForTesting` and `src/infra/concurrency/nonceAuthority.ts:564` `_resetNonceChainsForTesting` do (27-PLACEMENT section 3: state lives with its writer).

**Analog B:** `src/infra/escalate.ts` lines 1-4, 38-45 (imports and the unawaited alert).
```ts
import { sendCtxAlert } from './notifier.ts';
import type { ChainContext } from '../chain/index.ts';
...
    ctx.log.error({ ...fields, err, op }, what);
    sendCtxAlert(ctx, `*${what}* -- ${reason} (log op ${op})`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: `${op}.alert-failed` }, 'The alert for an escalated failure could not be sent');
    });
```
Apply: the import shape (infra-local `./notifier.ts`, `import type` for `ChainContext` only, matching the matrix row infra -> chain types). Alert text carries address + function name only; raw hex goes to the log, capped (RESEARCH Security). gasMath's narrow `{ chain, httpProvider }` context: accept a narrow structural type, not `ChainContext` (RESEARCH Table A note).

Core class: RESEARCH Pattern 1 (`CheckedInterface` with `decodeFunctionResult` and `parseError` overrides) and Pattern 2 (abitype `ReadResult`/`ReadArgs`, `Loose<>`). No in-repo analog for the subclass itself.

---

### `src/infra/abis.ts` (config, types)

**Analog:** `src/safety/honeypot/abi.ts` lines 9-22.
```ts
export const HONEYPOT_CHECKER_ABI = [
    'function checkV2(address router, address token, uint256 amountIn) external payable',
    ...
    'error QuoteFailed(string reason)',
] as const;
```
Apply to each array in `abis.ts` (today plain `[...]`, e.g. lines 6-9 `FACTORY_ABI`). The three `tuple(` lines are 69, 78, 81 (`exactInputSingle`, `quoteExactInputSingle`, `quoteExactOutputSingle`): write `(address tokenIn, ...) params`. Also fix the stale header comment (`// src/utils/abis.ts`, line 1). The `declare module 'abitype' { interface Register { intType: bigint; bigIntType: bigint; addressType: string } }` goes in this file or a sibling `.d.ts`; the only tracked `.d.ts` today is `dashboard/src/vite-env.d.ts`, so prefer the infra module.

---

### `scripts/check-fakes.ts` (gate script, AST batch) — extends the existing gate

**Analog:** `scripts/check-realpath-mocks.ts` (1,036 lines; read by range).

Header/usage comment convention (lines 1-30): requirement ID, what is allowed, usage lines, "How it decides (TypeScript AST, never a regex)".

Allow list by resolved path (lines 163-171, 194-204):
```ts
const ALLOWED_MODULES: ReadonlyArray<readonly [label: string, specifier: string]> = [
    ['logger', './src/infra/logger.ts'],
    ['notifier', './src/infra/notifier.ts'],
    ['broadcaster', './src/infra/broadcast.ts'],
    ['relay HTTP (axios)', 'axios'],
    ...
];
export function loadAllowList(): AllowList { ... if (file === undefined) throw new Error(`the allowed module ${label} ... does not resolve`) }
```
Empty-scan refusal and reached-file collection (lines 726-743):
```ts
    const rootFiles = collectRealpathFiles(root);
    if (rootFiles.length === 0) throw new Error(`no source files under ${root}; the scan checked nothing`);
    ...
    const files = collectReachedFiles([...rootFiles, ...setupFiles], allow.options, parsed);
    const result = checkRealpathMocks(files, allow, parsed);
    if (result.viUses === 0) throw new Error(`no use of vi found under ${root}; the scan checked nothing`);
```
Report line + exit codes (lines 746-766, 1011-1033): `file:line kind code -- detail`, one summary line, `0` clean / `1` violations / `2` usage or crash; `if (import.meta.main) process.exitCode = run(...)`.

Changes (RESEARCH Pattern 7): roots `test/{unit,integration,realpath,fork}` + every project's `setupFiles` (`checkVitestConfig` per project, today `project = 'realpath'` only, line 558); skip `vi` inside a `TypeQuery` (192 `typeof vi.fn` lines); `vi.spyOn` resolved to its import and banned for `src/` (logger allowed), `ethers`, `@flashbots/*`; realpath's `process.exit`-only spy rule unchanged; the D-10 cast rule through `ts.createProgram` (also `as never`); a `PENDING` map that fails on an entry whose file is clean or gone. Resolver helpers come from `scripts/check-vi-mock-paths.ts` (`loadResolverOptions` line 90, `resolveSpecifier` 131, `collectViBindings` 163, `isViReceiver` 184), as today.

Do not add a new self-test case set (D-02). The existing `--self-test` and `test/unit/realpathMockGate.test.ts` / `viMockGate.test.ts` are on Table B as "not a fake"; extension demonstrations go in the SUMMARY as one command's output.

---

### `scripts/check-type-coverage.ts` + floors JSON (gate script, spawn + JSON)

**Analog:** `scripts/lint-report.ts`.

Folder list and per-folder empty check (lines 33, 124-125):
```ts
export const LINT_FOLDERS = ['src', 'test', 'scripts', 'dashboard/src'] as const;
...
    for (const f of LINT_FOLDERS) if (report.folders[f] === 0) out.push(`no file linted in ${f}/`);
```
Spawn the tool by absolute `node_modules` path with `process.execPath`, temp dir, distinguish tool crash from findings (lines 183-203):
```ts
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-report-'));
    ...
        const r = cp.spawnSync(process.execPath, [ESLINT, '--format', 'json', '--output-file', json, ...LINT_FOLDERS], {...});
        if (r.status !== 0 && r.status !== 1) return fail([`ESLint exited ${r.status} (a crash or a config error)`, said]);
        ...
            results = JSON.parse(fs.readFileSync(json, 'utf8')) as EslintResult[];
        } catch (e) { return fail([`... JSON report could not be read: ...`]); }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
```
`fail()` helper (lines 173-176) prints `lint-report: FAIL <why>` to stderr and returns 1; `runCli()` + `if (import.meta.main) runCli();` (lines 222-228).

Apply: four runs (`--strict --json-output`, `--ignore-files` per RESEARCH Pattern 4, always ignoring `dashboard/**`, `.planning/**`, `vitest.config.ts` for root runs); fail on `totalCount === 0`, missing `correctCount`, or the tool's `error`; percent = `correctCount / totalCount` unrounded vs. 99, stored floor rounded down to a tenth (D-18).

---

### `scripts/check-coverage-floors.ts` + floors JSON + unreachable list (gate script, file-I/O)

**Analog 1:** `scripts/lint-report.ts` (same CLI/fail/exit shape as above; area-of-file lookup at line 80: longest-prefix `find(rel.startsWith(...))`).
**Analog 2:** `scripts/signing-census-exceptions.json` + `scripts/check-signing-census.ts:22-25, 2203-2276` for a stored floor beside the gate script (`floor` field, `below-floor` problem kind).

Apply: read `coverage-final.json` from the merged report, group by the five area prefixes, covered arms / total arms unrounded; fail on an area with no file (AC-36), on a stored floor not met, and on an unreachable-list entry that matches no branch or whose arm is covered. Keys `<file>#<function>#<normalised branch text>#<arm>`, not `line:col` (RESEARCH 4b).

---

### `lefthook.yml` (config, git hook)

**Analog:** `scripts/check-empty-files.sh` lines 1-21 (the hook it replaces; its INSTALL comment tells you a framework should "point it at this script") and `package.json` line 42 `format:check` globs; lint globs copy `eslint.config.mjs` `files` (lines 66, 73).

Use RESEARCH Pattern 6 YAML as written; commit it in the same commit as the `lefthook` dependency; `lint` job only after lint is at zero. Update the `check-empty-files.sh` header comment (INSTALL/UNINSTALL block) to say lefthook runs it.

---

### `.github/workflows/test.yml` (CI)

**Analog:** the existing step form, lines 64-75:
```yaml
      - name: Real-path mock-list gate (CHAR-01)
        # CHAR-01 / AC-02: <what it checks> ... <what makes it fail> ...
        run: npm run check:realpath-mocks
```
and the lint step at lines 178-186, whose comment says "Violations do not fail this step (lint reports only until Phase 31)": rewrite that comment and make `lint-report.ts` block (line 219 prints "violations are reported, not blocking"). Suite steps at lines 45-47 gain coverage + blob reporters; the floors step runs after them; `check:recordings-compared -- --sole-run` (line 57) stays right after the realpath step. Blob output under `coverage/` (already gitignored) or add `.vitest-reports/` to `.gitignore`.

---

### `eslint.config.mjs`

**Analog:** same file lines 39-56. Copy the "all options written out" comment and form for `restrict-template-expressions` (`allowNumber: true`, every other `allow*: false`). D-11 file exceptions go in a separate block like lines 58-63 (`files: [...]` + comment naming rule, file and guard); inline config stays off in `src/`.

### `vitest.config.ts`

**Analog:** same file lines 81-94. Remove the global `thresholds` (70%) block, or the per-suite coverage steps fail; keep `include: ['src/**/*.ts']` (makes untested files count). The fork project (lines 59-79) stays out of the coverage merge.

---

### Property tests (test, transform / concurrency)

**Analog 1 (pure rule):** `test/unit/minOut.test.ts` lines 6-7, 19:
```ts
import { describe, expect, it } from 'vitest';
import { FloorRefused, floorFromQuote, pctToBps } from '../../src/submission/minOut.ts';
describe('floorFromQuote(quoteOut, slippageBps)', () => {
```
**Analog 2 (real lock):** `test/realpath/nonceLock.test.ts` lines 114-125 (drives the graph's own `withNonceLock('eth', wallet, body, { op })`), and the unit-level `_resetNonceChainsForTesting` at `src/infra/concurrency/nonceAuthority.ts:564`.
Add RESEARCH Pattern 3 (`import * as fc`, `await fc.assert(...)`, `process.env.CI ? { seed: 20261221 } : {}`, `fc.scheduler()`). Buy/sell claim properties target `src/execution/buyState.ts:63-100` and `src/infra/concurrency/exitManager.ts:91` directly.

### `test/unit/infra/contractRead.test.ts` (pure)

**Analog:** `test/unit/minOut.test.ts` (direct src import, no mocks). Cases from RESEARCH Pattern 1's behavior table.

### `test/realpath/contractResult.test.ts` (AC-10)

**Analog:** `test/realpath/amountReaders.test.ts` lines 24-27, 46-51:
```ts
import { encodeResult } from './harness/chain.ts';
import { createScenario, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
...
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ... } });
    sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [decimals]));
```
A handler form is in `test/realpath/characterization/fullSellLocked.test.ts:26-30` (`sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => ...)`). Over-range answers need raw bytes, not `encodeResult` (which would encode a valid value). Assert alerts/logs with `recordedAlerts`, `recordedLogs` from `harness/capture.ts`.

---

### `.planning/audit/tools/lib.ts` + `PROTOCOL.md` (D-21)

**Analog:** `lib.ts` lines 86-99:
```ts
export const TRIAGE_OUTCOMES = ['confirmed', 'NOT-A-BUG', 'fixed', 'unreproduced', 'duplicate'];
export const PHASE24_ONLY_OUTCOMES = ['duplicate'];
export const CLOSURE_RECORD_PHASES = ['25', '27'];
export const TRIAGE_PHASES = ['23', '24', ...CLOSURE_RECORD_PHASES];
export const closureSection = (phase: string): string => (phase === '25' ? 'PROTOCOL.md section 11' : 'PROTOCOL.md sections 11 and 12');
```
Apply: add `'28'`, extend `closureSection` for 28, add the won't-fix outcome (restricted to phase 28 the way `PHASE24_ONLY_OUTCOMES` restricts `duplicate`). Readers to update: `check.ts:488, 492, 914, 938`, `set-triage.ts:57, 204, 207`. PROTOCOL entry: copy the shape of section 12 ("Phase 27 closure record (plan 27-01)", one paragraph naming the command, the record fields and the one shared list) as section 13.

---

### Dashboard render tests (D-20)

No render-test analog exists (the three files say so: `test/unit/dashboard/pauseBanner.test.ts:4-13`). Keep each file's stated behavioral contracts (pauseBanner lists six at lines 15-22) as the case list. Remove the three entries from `ALLOW_LIST` in `test/unit/sourceTextGate.test.ts:105-111` in the same commit the files stop reading source. A jsdom environment is per-file (`// @vitest-environment jsdom`) since the unit project sets `environment: 'node'` (`vitest.config.ts:19`); the fake-ban gate must still see these files.

### Stryker config in the phase folder

No in-repo analog. Use RESEARCH Pattern 5 verbatim (own `stryker/vitest.config.ts` mirroring `vitest.config.ts` unit/realpath project blocks lines 13-56 without `fork`; `inPlace: true`; throwaway clone).

## Test rewrite kinds (the 81 Table B files)

| Kind | Table B rows | Analog |
|---|---|---|
| K1: stay in place, fakes removed, real temp DB | "stay" rows (e.g. `unit/riskManager`, `unit/anti-rug/dryRunTimestamp`, `integration/api/auth`, `health`, `risk`, `trades`, `unit/preflight/crossEnvRules`, `staleData`, `unit/configEnvVar`) | `test/unit/db.test.ts` lines 5-8 |
| K2: moved to `test/realpath/`, calls the named module with everything below real (D-08) | most "RP" rows | `test/realpath/characterization/fullSellLocked.test.ts` lines 1-30 |
| K3: wiring test driving the whole bot (`botWiring`, `pauseFlow`, `killswitchCheckpoints`, `twoStageSigint`, `exitFailedHeldResume`) | the "(wiring)" rows | `test/realpath/ordering/boot.test.ts` lines 53-62 (`createScenario`, `restartGraph`, `createTempDbFile`) |
| K4: case deleted, covered by an existing real-path test (D-09 strict match) | rows marked "check D-09" | none to copy; record "deleted case -> covering test path" in the AC-26 list |

**K1 excerpt** (`test/unit/db.test.ts:5-8`): no `vi.mock`, real module, a test DB from the helper; `test/rails/initSetup.ts` already inits real modules per file (lines 1-30 explain the rule: only modules the file's own graph loaded, and only when real).
```ts
import { describe, it, expect } from 'vitest';
import { createTestDb } from '../helpers/testDb.ts';
import { normalizeLegacyMainnetRows, makeIsTokenSnipedStmt } from '../../src/infra/db/index.ts';
```
Env: `vi.stubEnv` / restore (TESTU-015, TESTI-015), not direct `process.env` writes.

**K2 excerpt** (`fullSellLocked.test.ts`): imports only from `../harness/*` and shared triage fixtures; a scenario, then the module under test:
```ts
import { encodeResult, REVERT_EMPTY, harnessState } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, ... } from '../harness/world.ts';
...
async function armed(overrides?: Record<string, string>) {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}
```
Reuse the fixtures under `test/realpath/triage/fixtures/` (`AUD-API-001-dashboard-sell.ts`, `AUD-EXIT-001-sell-path.ts`, `AUD-EXIT-002-position.ts`) before writing new helpers. Replace `x!` with a throwing helper (Discretion), not a cast.

**K3:** same harness, plus `restartGraph(scenario)` for resume and `useFixedClock`/`stepFor` for timing; assert on recorded logs/alerts and DB rows, not on internal calls.

## Shared Patterns

### Log + alert (contract check, promise sites)
**Source:** `src/infra/escalate.ts:38-45` (`escalate`), `:56-67` (`contain`).
**Apply to:** contractRead alerts; the 18 `src/` promise sites (Table E): `.catch((err) => ctx.log...({ op }))` on the returned promise; `contain(p, ctx, op, what)` where a ctx exists. Keep `on`/`off` handler identity.

### Gate script shape
**Source:** `scripts/lint-report.ts:173-228`, `scripts/check-realpath-mocks.ts:746-766, 1011-1033`.
**Apply to:** all three new gate scripts: header comment with requirement ID and failure conditions; exit 0/1/2; refuse an empty scan; `if (import.meta.main)`; `package.json` `check:*` script entry (lines 28-39 form).

### CI step comment
**Source:** `.github/workflows/test.yml:64-75`. **Apply to:** each new blocking step: requirement ID, what it checks, what fails it.

### Test seams for module state
**Source:** `src/exit/positionMemory.ts:180`, `src/infra/concurrency/nonceAuthority.ts:564` (`_reset...ForTesting`). **Apply to:** contractRead's alert-once Set.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| Dashboard render tests (3) | test | UI events | No jsdom/testing-library test exists yet; use the packages pinned in D-20 |
| `stryker/` config + run script | config | batch | Stryker never ran in repo; RESEARCH Pattern 5 |
| `CheckedInterface` class body | service | transform | No ethers subclass exists; RESEARCH Pattern 1 |

## Metadata

**Analog search scope:** `src/infra`, `src/exit`, `src/safety/honeypot`, `scripts/`, `test/realpath` (harness, characterization, ordering), `test/unit`, `test/rails`, `.planning/audit/tools`, `.github/workflows`, root configs.
**Files scanned:** about 25.
**Pattern extraction date:** 2026-12-21
