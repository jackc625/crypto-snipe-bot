# Phase 25: Behavior-Neutral Cleanup & Dependencies - Pattern Map

**Mapped:** 2026-12-08
**Files analyzed:** 34 groups (new + modified; touch lists in 25-RESEARCH.md are referenced, not repeated)
**Analogs found:** 28 / 34

All analog paths below are git-tracked source (checked with `git ls-files`). Nothing under `data/` or `.env` was read.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/env/loadEnv.ts` (name: planner) + hold-back side-effect module | utility (env loader) | file-I/O, once-at-boot | `src/main.ts` `readStartEnv` (L229-242); `src/guards/directEntry.ts` (first-import module convention) | exact |
| `src/config.ts`, `src/utils/notifier.ts` (remove `dotenv.config()`) | config | boot | self (L6 / L17) | n/a (deletion) |
| Every env-loading entry point: `src/main.ts`, `scripts/{pause,resume,db-init,db-upgrade,capture-launch,preflight,audit-honeypot-checker,telegram-login,recover-sell-ladys}.ts`, `contracts/scripts/deploy-honeypot-checker.ts` | entry point | boot | `scripts/audit-honeypot-checker.ts:11` (`import 'dotenv/config'` as first import) | exact |
| Test: loader once-only (AC-14) + first-import source scan (AC-13, env-free script list per D-11) | test | static scan | `test/helpers/sourceGraph.ts`; `test/unit/envExampleSpecs.test.ts` | exact |
| `test/unit/rails/dotenvSrcSkip.test.ts`, `test/rails/probes/dotenvProbe.ts`, `notifierProdPathProbe.ts`, `test/realpath/triage/AUD-DB-005.test.ts` + `fixtures/logLevelOrder.ts`, `test/realpath/env/fixtures/vitestFlagChild.ts`, `envMatrix.test.ts`, `mainEntry.test.ts` | test (update) | railed child | self | n/a |
| Alert builder module (`formatHoneypotLine` + V2/V3 builders) | utility (pure) | transform | `src/bot.ts:2385-2391` / `:2780-2784` (inline alert strings); types `src/utils/honeypot/types.ts:31-65` | role-match |
| `src/bot.ts` CLEAN-05 edits (L2352, 2391, 2393-2394, 2762, 2784, 2786-2787) | controller (buy path) | event-driven | self | n/a |
| Alert-builder test (AC-17, failing first) | test | unit | `test/unit/envExampleSpecs.test.ts` (pure function + inline fixtures) | partial |
| `.planning/audit/decisions/CLEAN-05.json`, `OD-13.json`; edits `OD-70.json`, `proposed/SCRIPTS-03.json`, findings JSONs | config (audit card) | static | `.planning/audit/decisions/OD-74.json` | exact |
| `src/anti-rug/registry.ts` (cycle 1 leaf) | service (state leaf) | in-memory state | `src/anti-rug/detector.ts:986-1130` (`registerAntiRugPosition`/`unregisterAntiRugPosition`) | role-match |
| `src/alphaDrop.ts`, `src/telegramListener.ts`, `src/bot.ts:4177` (cycle 2: inject handlers) | service | event-driven | `startTelegramListener(contexts, opts: TelegramListenerOptions = {})` at `src/telegramListener.ts:137` | exact (extend `opts`) |
| `.dependency-cruiser.cjs`, `knip.json`, `.prettierrc.json`, `.prettierignore`, `.git-blame-ignore-revs`, `.nvmrc`, `.gitattributes` | config | static | RESEARCH Patterns 3-5 (no repo analog); `.gitattributes` exists (1 rule) | no analog / extend |
| Shared Node-floor helper `assertNodeFloor(tool)` + 22 call sites | utility (guard) | boot | `scripts/db-upgrade.ts:102-111` (`refuse` + `assertRuntime`); `scripts/backup-state.ts:82-89` | exact |
| Node-floor test + db-upgrade accepts-26/refuses-older test (AC-41); manifest test (AC-38/39) | test | unit/railed child | `test/unit/commitTaxonomyGate.test.ts` (railed child running a script) | role-match |
| `scripts/check-empty-files.sh` (R9) | utility (git hook) | file-I/O | self (L23-40) + RESEARCH "R9 staged-blob check" | n/a |
| R9 test (AC-26, failing first) | test | railed child, temp git repo | `test/unit/commitTaxonomyGate.test.ts` | exact |
| `.env.example` sync test (AC-25) | test | static scan | `test/unit/envExampleSpecs.test.ts` + `test/unit/envNumberScan.test.ts` + `test/helpers/sourceGraph.ts` | exact |
| `test/fork/helpers/hardhatChildEnv.ts` (drop 3 keys), `test/unit/rails/hardhatChildEnv.test.ts` (flip) | test helper | env build | self (L28-40) | n/a |
| Fork tests: shared tripwire + throw/`ctx.skip` (AUD-TESTI-021/-024) | test | fork | `test/fork/helpers/realMainnetGate.ts` (`requireRealMainnetGate`) | exact |
| `contracts/hardhat.config.ts` (moved; dotenv path + harness skip, no ALCHEMY fallback) | config | boot | root `hardhat.config.ts:1-9, 96-101` | self (move + edit) |
| `contracts/package.json`, `contracts/tsconfig.json`, `contracts/package-lock.json` | config | static | RESEARCH § Contracts package (exact pins) | no repo analog |
| `scripts/backup-state.ts` (IGNITION_ROOT, CHAIN1_JOURNAL, drop BOT_STATE_BAK, floor helper) | utility | file-I/O | self L82-89, L192-203 | n/a |
| `src/api/middleware/auth.ts` (uuid -> `crypto.randomUUID()`) | middleware | request-response | self L7, L61 | n/a |
| Root `package.json`, `.npmrc` (delete), `.github/workflows/test.yml` (L24-26, 158-160, 173-178, 209-214) | config | static | self | n/a |
| Deletions: `scripts/addLiquidity.ts`, `scripts/deploySepoliaTest.ts`, `test/realpath/triage/AUD-SCRIPTS-001.test.ts`, dead code per CLEAN-02 | n/a | n/a | n/a | n/a |

## Pattern Assignments

### Env loader module (utility, file-I/O) — NEW

**Analog:** `src/main.ts` lines 229-242 (private-object dotenv merge, today's semantics)
```typescript
export function readStartEnv(envPath?: string): NodeJS.ProcessEnv {
    const fromFile: Record<string, string> = {};
    if (envPath !== undefined || !process.env.VITEST) {
        dotenv.config({ path: envPath, processEnv: fromFile, quiet: true });
    }
    return { ...fromFile, ...process.env };
}
```
Copy: the `processEnv: fromFile` private load + "shell wins" merge; the `!process.env.VITEST` truthiness (same as `src/config.ts:6`). Add per RESEARCH Pattern 1: explicit `path: path.resolve(process.cwd(), '.env')`, `override: false`, `quiet: true`, `Symbol.for(...)` once-guard, `holdBack` (LOG_LEVEL) for legacy-order entries only (NOT preflight / audit-honeypot-checker — D-03 table).

**Header convention:** copy the doc-comment style of `src/guards/directEntry.ts` lines 1-13 (states why it must be first, what it reads, Phase 26 ESM note). Today's site comment to preserve in spirit (`src/config.ts:5`, `src/utils/notifier.ts:16`):
```typescript
// SAFE-02 / D-01 (src layer): skip the .env file under Vitest. The setup layer blocks the read independently.
if (!process.env.VITEST) dotenv.config();
```
Both lines are removed from config.ts/notifier.ts in the R5 commit (and `import * as dotenv` with them).

**LOG_LEVEL reader to keep untouched** (`src/utils/logger.ts:6-10`):
```typescript
export const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
```

### Entry points: first import (entry point, boot)

**Analog:** `scripts/audit-honeypot-checker.ts` lines 9-12 — the only entry already env-first:
```typescript
// No private key needed — read-only.

import 'dotenv/config';
import { ethers } from 'ethers';
```
Copy: a side-effect-only import as the very first import line (`import './env/load'` or the hold-back variant). For `src/main.ts`, it must sit consistent with `mainEntry.test.ts` "(4) the boot entry imports nothing stateful". `readStartEnv` in main.ts stays or folds into the loader (planner), but the comment at L232-235 about logger-before-config order must stay true.

### Alert builder (utility, transform) — NEW

**Analog:** `src/bot.ts` lines 2385-2391 (V2) — current inline string; the builder takes the same fields:
```typescript
const safeEvidence = honeypotResult.verdict === 'safe' ? honeypotResult.evidence : null;
const buyTaxLine = safeEvidence ? `BuyTax: \`${safeEvidence.buyTaxBps}bps\`\n` : '';
const sellTaxLine = safeEvidence ? `SellTax: \`${safeEvidence.sellTaxBps}bps\`\n` : '';
await sendCtxAlert(ctx, `*New Token Detected!*\nSymbol: \`${symbol}\`\nDecimals: \`${decimals}\`\nW${ctx.chain.nativeCurrency} LP: \`${nativeLiquidity} ${ctx.chain.nativeCurrency}\`\nLocked: \`${locked ? "Yes" : "No"}\`\nHoneypot: \`${isHoneypot ? "Yes" : "No"}\`\n${buyTaxLine}${sellTaxLine}Antibot: ...`);
```
V3 at `:2784` (`*New V3 Token Detected!*`, `Fee Tier`, `Pool:`). Only the `Honeypot: ...` segment changes to `Honeypot check: passed|failed|unknown (<evidence.method>)` (D-04); every other byte of both templates must stay identical. Input type from `src/utils/honeypot/types.ts:31-65`: `HoneypotResult` union (`safe|unsafe|unknown`), `evidence.method: 'on-chain-contract' | 'eth_simulateV1' | 'bytecode-scan'` — render all three.

**Skip-log edit (D-05)**, `src/bot.ts:2393-2394` (V2) and `:2786-2787` (V3):
```typescript
if (isHoneypot || !locked || !sufficientLiquidity || ...) {
    ctx.log.info({ token: targetToken, checks: { isHoneypot, antibot: 'not checked', ... } }, 'Safety checks failed, skipping');
```
Drop `isHoneypot ||`; replace `isHoneypot` in `checks` with the verdict + method field (shape: planner). Delete `const isHoneypot = false;` at `:2352` and `:2762`.

### Decision cards (config, static) — NEW `CLEAN-05.json`, `OD-13.json`

**Analog:** `.planning/audit/decisions/OD-74.json` — fields `id`, `title`, `area`, `capital`, `status: "decided"`, `options[]` each with `id`, `name`, `behavior_impact`, `risk` (read the rest of that file for the ruling/decision fields before writing). Validated by `.planning/audit/tools/check.ts` (AC-54).

### Cycle 2 break (service, event-driven)

**Analog/extension point:** `src/telegramListener.ts:137`
```typescript
export async function startTelegramListener(contexts: ChainContext[], opts: TelegramListenerOptions = {}): Promise<TelegramListenerHandle> {
```
Caller `src/bot.ts:4177` `telegramHandle = await startTelegramListener(contexts);`. Edges to remove: `src/alphaDrop.ts:55` `const { handleNewPairForChain } = await import('./bot');` and `:66` `const { handleNewV3PoolForChain, v3LiquidityGate } = await import('./bot');`. Pass these three from bot.ts through the listener into `handleAlphaDropForChain` (imported at `telegramListener.ts:9`). Update realpath tests that call these directly.

### Cycle 1 break: `src/anti-rug/registry.ts` (service leaf)

**Analog:** `src/anti-rug/detector.ts` `registerAntiRugPosition` (:986) / `unregisterAntiRugPosition` (:1093); importers `src/exitEngine.ts:34`, `src/anti-rug/exitTrigger.ts:59`, `src/anti-rug/dryRunOutcomes.ts:26`. Constraint (RESEARCH Pattern 3): the listener start (`startChainAntiRugListener`) must not be reachable from the leaf; static imports only, no runtime callback registration. Planner must read detector.ts 975-1130 in full.

### Node-floor helper (utility, guard) — NEW

**Analog:** `scripts/db-upgrade.ts` lines 102-111
```typescript
function refuse(code: string, message: string): never {
    fs.writeSync(2, `db-upgrade: refused: ${code}: ${message}\n`);
    process.exit(1);
}

function assertRuntime(): void {
    if (process.versions.modules !== '127') {
        refuse('DB_UPGRADE_BAD_RUNTIME', `requires Node 22.16.0 (ABI 127); this is Node ${process.version} (ABI ${process.versions.modules})`);
    }
}
```
Top-level variant to replace (`scripts/backup-state.ts:82-89`):
```typescript
if (process.versions.modules !== '127') {
    console.error(`backup-state: requires Node 22.16.0 (ABI 127); ...`);
    process.exit(1);
}
```
Copy: tool-prefixed stderr message + exit 1; switch the predicate to major `< 26`. Keep each tool's refusal code/prefix. All 22 sites (list in RESEARCH § Node 26 facts) in one commit (Pitfall 10).

### `scripts/check-empty-files.sh` (R9)

Current (L33-40) uses working-tree size via `mapfile -t staged < <(git diff --cached --name-only --diff-filter=AM)`. Replace with RESEARCH "R9 staged-blob check": `cd "$(git rev-parse --show-toplevel)"`, `-z` names, `git cat-file -s ":$f"`. Keep `ALLOW_REGEX` (L28) and header.

### R9 test / Node-floor tests (test, railed child)

**Analog:** `test/unit/commitTaxonomyGate.test.ts` lines 1-12
```typescript
// ... The self-test builds throwaway git repos under the OS temp folder ... It runs in a railed child
// because the script is a separate program with its own exit codes, and because git may only be started
// from scripts/ (test/unit/rails/spawnSites.test.ts).
import { describe, it, expect } from 'vitest';
import { spawnRailedChild } from '../rails/spawnRailedChild';
```
Railed-child call shape from `test/unit/rails/dotenvSrcSkip.test.ts:23-28`:
```typescript
return spawnRailedChild('npx', ['ts-node', 'test/rails/probes/dotenvProbe.ts', target], {
    withVitestEnv,
    timeoutMs: CHILD_TIMEOUT_MS,
});
```
Note the git-spawn rule: git starts only from `scripts/`, so the temp-repo builder lives in a script/fixture child, not the test.

### `.env.example` sync test (test, static scan)

**Analog:** `test/unit/envExampleSpecs.test.ts` lines 1-20 — header style (phase/plan/AC), fs-only read ("no dotenv into process.env, no git"), checker run on the real file **and** inline fixtures so the gate is shown able to fail. Key discovery: `test/helpers/sourceGraph.ts` (`loadRepoModules(dirs)` L111, `moduleExporting` L140, `reachable` L147) + `test/unit/envNumberScan.test.ts` (literal + template keys).

### Loader tests AC-13/AC-14

Use `sourceGraph.loadRepoModules(['src','scripts'])`; find the loader by `moduleExporting(mods, '<loader symbol>')` (never by file name, per sourceGraph header L4-5); assert each env-using entry's first specifier resolves to it; assert the D-11 env-free script list loads no dotenv.

### Fork harness (R10)

`test/fork/helpers/hardhatChildEnv.ts:28-40` — env starts from `parse(test/.env.test)`; add a delete of `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY`, `ALCHEMY_URL` before the rails preload. Header L15-16 forbids new env vars (D-ROLLBACK) → use a `Symbol.for` marker from the rails preload for the config's dotenv skip. Per-file gate: import `requireRealMainnetGate` from `test/fork/helpers/realMainnetGate.ts` instead of inline chainId predicates.

### `contracts/hardhat.config.ts` (moved)

Root `hardhat.config.ts:7-9` `import * as dotenv from "dotenv"; dotenv.config();` → explicit `path.resolve(__dirname, '..', '.env')`, skipped under the harness marker. L98-99:
```typescript
url: process.env.ETH_FORK_RPC_URL || process.env.ALCHEMY_URL || '',
enabled: !!process.env.ETH_FORK_RPC_URL || !!process.env.ALCHEMY_URL,
```
→ `ETH_FORK_RPC_URL` only. Do the `git mv` as a pure-rename commit first if bytes must match; `TASK_COMPILE_SOLIDITY_GET_SOURCE_PATHS` subtask moves unchanged.

### Small edits

- `src/api/middleware/auth.ts:7` `import { v4 as uuidv4 } from 'uuid';` / `:61` `const token = uuidv4();` → `crypto.randomUUID()` (node `crypto`).
- `scripts/backup-state.ts:194,200,201`: `IGNITION_ROOT`, `CHAIN1_JOURNAL` → `contracts/ignition/...`; `FIXED_REQUIRED = [DB_FILE, CHAIN1_JOURNAL, BOT_STATE_BAK]` loses `BOT_STATE_BAK` in the R7 commit (+ self-check fixtures).
- `.github/workflows/test.yml` L24, 158, 173, 209 `node-version: '22'` → `node-version-file: '.nvmrc'`; L26, 160, 178, 214 drop `--legacy-peer-deps`.
- `.npmrc` (only line `legacy-peer-deps=true`) → delete after R11 + flashbots override.
- `.gitattributes` today: one rule `.planning/intel/** text eol=lf` (keep) + add `* text=auto eol=lf`, `ignition/deployments/** -text`.

## Shared Patterns

### File header comments
**Source:** every analog (`test/unit/envExampleSpecs.test.ts:1-9`, `test/fork/helpers/hardhatChildEnv.ts:1-18`, `src/guards/directEntry.ts:1-13`)
**Apply to:** all new files. First line `// <repo path>`, then phase/plan/requirement IDs and the why.

### VITEST gate truthiness
**Source:** `src/config.ts:6` `if (!process.env.VITEST)`. **Apply to:** env loader, unchanged truthiness (env-matrix recording depends on it, Pitfall 4).

### Railed children for any spawned process
**Source:** `test/rails/spawnRailedChild` (`spawnRailedChild`, `checkSpawnLimits`, `REPO_ROOT`). **Apply to:** R9 test, Node-floor/db-upgrade tests, loader probe tests.

### Symbol-based module lookup
**Source:** `test/helpers/sourceGraph.ts:134-145`. **Apply to:** AC-13 test, env-matrix harness update, `.env.example` sync test (survives Phase 27 moves).

### Refusal format for script guards
**Source:** `scripts/db-upgrade.ts:102-105` (`<tool>: refused: <CODE>: <msg>` to fd 2, exit 1). **Apply to:** Node-floor helper.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `.dependency-cruiser.cjs` | config | static | No cruiser config yet; use RESEARCH Pattern 3 verbatim |
| `knip.json` | config | static | Use RESEARCH Pattern 4 |
| `.prettierrc.json`, `.prettierignore`, `.git-blame-ignore-revs` | config | static | Use RESEARCH Pattern 5 |
| `.nvmrc` | config | static | `26.14.0` |
| `contracts/package.json` / `tsconfig.json` | config | static | Use RESEARCH § Contracts package exact pins |
| Zero-executed-tests check for `test:fork` | utility | batch | JSON-report check (cf. `scripts/check-knownbug-flips.ts` pattern, not read here) |

## Metadata

**Analog search scope:** `src/`, `src/guards/`, `src/utils/`, `scripts/`, `test/unit/`, `test/helpers/`, `test/fork/helpers/`, `test/rails/`, `.planning/audit/decisions/`, `.github/workflows/`, root configs
**Files scanned:** ~25
**Pattern extraction date:** 2026-12-08
