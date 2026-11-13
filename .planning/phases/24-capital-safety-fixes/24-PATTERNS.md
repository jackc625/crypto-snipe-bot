# Phase 24: Capital-Safety Fixes - Pattern Map

**Mapped:** 2026-11-13
**Files analyzed:** 22 new or rebuilt pieces (the priority set named by the orchestrator, plus the files they touch)
**Analogs found:** 20 / 22

All analog paths below are git-tracked source (checked with `git ls-files`). Line numbers are from HEAD `5e5948a`. `.planning/codebase/*.md` was not used (stale).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/utils/nonceAuthority.ts` (rebuild: ALS owner, priority lane, bounded waits) | utility (lock primitive) | event-driven / request-response | itself (`:43-87`) + `src/utils/withTimeout.ts` (timer discipline) + `src/utils/processLock.ts` (typed error class) | exact (in-place rebuild) |
| `src/utils/provider.ts` (single per-chain WS owner, `staticNetwork`, `FetchRequest.timeout`) | service (connection owner) | event-driven / streaming | itself (`:7-52` per-chain caches) + `src/bot.ts:1550-1615` (backoff loop to replace) | role-match |
| `src/bot.ts` WS writers `:1557-1564`, `:1598-1606`, `:1816-1818`; `src/anti-rug/detector.ts:921-929` | subscriber call sites | event-driven | `src/bot.ts:1550-1615` | exact (code to be removed) |
| `src/bot.ts` global `unhandledRejection` + shutdown once-guard | controller (process lifecycle) | event-driven | `src/bot.ts:2249-2296` `createTwoStageShutdown` | exact |
| `src/bot.ts` handlers: sync claim + reserve (D-13) | controller | request-response | `src/utils/nonceAuthority.ts:63-77` (sync check-and-set on a module Map) | role-match |
| `src/utils/dbSchema.ts` versions 8+ | migration | CRUD / batch | `src/utils/dbSchema.ts:155-213` (v6, v7 transaction + PRAGMA guard) and `:67-91` (v3 table rebuild) | exact |
| write-ahead `buy_intents` + boot reconciliation (statements in `src/utils/db.ts`, logic in `src/bot.ts`) | model + service | CRUD + chain-truth reconcile | `src/utils/dbSchema.ts:113-136` (v5 table create), `src/utils/db.ts:71-80` (db.transaction batch insert) | role-match |
| `src/utils/db.ts` pragmas (`synchronous=FULL`) + D-54 no-write open path | config / model | file-I/O | `src/utils/db.ts:30-42`; `src/utils/dbPath.ts:148-158` (read-only open) | exact |
| D-54 read-only preflight DB open (new function, e.g. `openReadOnlyForPreflight` in `src/utils/dbPath.ts`) + `src/preflight.ts:49` import change | utility | file-I/O (read-only) | `src/utils/dbPath.ts:148-200` `readSchemaFacts` / `readSchemaFactsNoTouch`; `scripts/forensic-db.ts` header `:12-31` (copy-then-open method) | exact |
| `src/utils/dbPath.ts:178-200` probe copy beside the DB (D-51) | utility | file-I/O | itself | exact (in-place) |
| `src/utils/processLock.ts` machine-wide `defaultLockDir()` (D-07) | utility | file-I/O | itself `:76-87`, `:119-137` | exact (in-place) |
| shared numeric env parser (`readEnvNumber` in `src/config.ts`) | utility | transform | `src/utils/mevStrategies/flashbots.ts:52-64` `parsePositiveIntClamped`; `src/bot.ts:334-344`; `src/exitEngine.ts:436-449` | role-match (all three fail open; new one must fail closed) |
| consumers: `src/riskManager.ts:28-31`, `src/config.ts:291-304`, `src/api/routes/risk.ts:80-82`, `src/api/routes/chains.ts:88-90` | config | transform | the parser above | n/a (call-site swaps) |
| bps floor helper `floorFromQuote` (near `src/exitEngine.ts:474-497`) | utility | transform | `src/exitEngine.ts` `computePublicMinOut` | role-match |
| `scripts/revert-proof.ts` | utility (CLI tool) | batch / git + vitest | `scripts/verify-prod-untouched.ts` (header `:1-40`, child-run model) + `scripts/check-commit-taxonomy.ts:84-91, :350-376` (cited-ID matching) | role-match |
| `test/realpath/harness/knownBug.ts` add `fixedBug` (or new `test/realpath/harness/fixedBug.ts`) | test helper | transform | `test/realpath/harness/knownBug.ts:28-125` | exact |
| `test/realpath/triage/AUD-*.test.ts` knownBug → fixedBug conversions | test | event-driven | `test/realpath/triage/AUD-TX-001.test.ts` | exact |
| `.planning/audit/tools/check.ts --stage phase24` | utility (register checker) | batch | itself: `:113-114` Stage, `:571-593` `triagePopulation`, `:686-725` `checkTriage`, `:1401-1418`, `:1422-1443` | exact |
| `.planning/audit/inputs/phase24-population.json` | config (data file) | n/a | `.planning/audit/inputs/triage-population.json` | exact |
| real-DB-copy migration check (R9, e.g. `scripts/migration-copy-check.ts` or test) | utility | file-I/O | `scripts/forensic-db.ts` (copy E → W method) + `test/realpath/migrations/migrations.golden.test.ts` + `scripts/backup-state.ts --verify` | role-match |
| `test/fork/fixtures/rugs/eth-v3-<slug>.json` (D-55 capture) | fixture | n/a | `test/fork/fixtures/rugs/eth-v2-horse.json` (filled) + `eth-v3-CANDIDATE.json` (V3 field set) | exact |
| fork replays (OD-14, UFV-01..09) | test (fork) | request-response | `test/fork/deliberateBuyReplay.fork.test.ts:250-275`; NOT `antiRugDetector.fork.test.ts:785-797` (skips) | exact |
| crash / process-lock / kill-point tests (AC-19/20/25/26/33/65) | test | event-driven | `test/realpath/triage/fixtures/crashRun.ts` + `unhandledRejectionCrash.ts`, `wsReconnectRefused.ts`, `bundleWaitCrash.ts`, `hostHeaderCrash.ts` | exact |

## Pattern Assignments

### `src/utils/nonceAuthority.ts` (lock primitive, rebuild)

**Analog:** itself. Keep the module shape; replace the internals.

**Keep verbatim** (imports, singleton guard, test reset) — lines 40-46, 85-87:
```typescript
import { EPOCH } from '../guards/epoch';
import { registerSingleton } from '../guards/singleton';

registerSingleton('nonceAuthority', __filename, EPOCH);
const chains = new Map<string, Promise<unknown>>();   // → becomes Map<string, WalletLock>
...
export function _resetNonceChainsForTesting(): void {
    chains.clear();
}
```

**Keep the signature as a function declaration** (census rule: `scripts/check-signing-census.ts:599-604, :762` only recognizes a `FunctionDeclaration` named `withNonceLock`, op at arg index 1) — line 63:
```typescript
export async function withNonceLock<T>(walletAddress: string, op: () => Promise<T>): Promise<T> {
    const key = walletAddress.toLowerCase();
```
Add a third optional arg `{ lane?: 'priority' | 'routine'; op?: string }` (RESEARCH Pattern 1). The re-entrancy check must run synchronously before the first `await`, the same reasoning the current header gives for its sync get/set (lines 12-17).

**Typed error pattern** — copy from `src/utils/processLock.ts:47-57`:
```typescript
export type ProcessLockErrorCode = 'PROCESS_LOCK_HELD' | 'PROCESS_LOCK_MECHANISM';
export class ProcessLockError extends Error {
    readonly code: ProcessLockErrorCode;
    constructor(code: ProcessLockErrorCode, message: string, cause?: unknown) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'ProcessLockError';
        this.code = code;
    }
}
```
→ `NonceLockError` with codes such as `NONCE_LOCK_REENTRANT`, `NONCE_LOCK_WAIT_TIMEOUT`, `NONCE_LOCK_PREEMPTED`; message names re-entrancy (AC-21).

**Waiter timer discipline** — copy from `src/utils/withTimeout.ts:40-55` (`setTimeout` + `unref` guard + clear in `finally`, reject with a real `Error`). The timeout handler must also splice the waiter out of its queue (D-06).

**Test hooks:** `test/realpath/triage/fixtures/AUD-TX-002-lock.ts:35-38` `graphWithNonceLock()` imports the graph instance; keep the export name.

---

### `src/utils/provider.ts` (single per-chain WS owner)

**Analog:** itself (per-chain cache maps) + the loop it replaces in `src/bot.ts`.

**Current cache shape** (lines 7-8, 33-52):
```typescript
const httpProviders = new Map<string, JsonRpcProvider>();
const wsProviders = new Map<string, WebSocketProvider>();
...
export function removeWsProvider(network: string): void {
    const provider = wsProviders.get(network);
    if (provider) { provider.destroy(); wsProviders.delete(network); }
}
```

**HTTP provider change** (line 23 today `new ethers.JsonRpcProvider(url)`): build a `FetchRequest` with `.timeout = RPC_TIMEOUT_MS` and pass `{ staticNetwork: <Network> }` (AUD-TX-028, D-04).

**Backoff loop to copy then delete** — `src/bot.ts:1591-1615` (V2) and `:1550-1578` (V3):
```typescript
let reconnectDelay = 1000;
const maxDelay = 60000;
...
while (true) {
    await new Promise(r => setTimeout(r, reconnectDelay));
    reconnectDelay = Math.min(reconnectDelay * 2, maxDelay);
    try {
        const newWsProvider = new WebSocketProvider(ctx.chain.wsRpcUrl!, ctx.chain.chainId);
        ctx.wsProvider = newWsProvider;           // ← one of four writers to remove
        ...
        (newWsProvider.websocket as any).on('close', handleWsClose);
        break;
    } catch (err) { ... }
}
```
Keep the 1 s → 60 s doubling numbers (add jitter); replace construction with the creator form `new WebSocketProvider(() => { const ws = new WebSocket(url); ws.on('error', onError); return ws; }, chainId)` and judge success on the socket `'open'` event (construction never throws — RESEARCH Pattern 6). Remove the other writers: `src/bot.ts:1557/1564`, `:1598/1606`, `:1816/1818`, `src/anti-rug/detector.ts:921-929`, and the dashboard restart path in `src/api/routes/chains.ts`.

**Proof tests already present:** `test/realpath/triage/fixtures/wsReconnectRefused.ts`, `AUD-ANTIRUG-001/002/025.test.ts`, `AUD-BUY-008.test.ts`; listener baseline `test/realpath/ordering/boot.test.ts` (AC-42).

---

### `src/bot.ts` global rejection handler + controlled shutdown once (D-01)

**Analog:** `src/bot.ts:2249-2296` `createTwoStageShutdown`.
```typescript
function stage(signal: string): void {
    if (shuttingDown) {
        shutdownLog.error({ signal }, 'Second signal — forcing immediate exit');
        process.exit(130);            // ← a second rejection must NOT reach this
        return;
    }
    shuttingDown = true;
    const graceTimer = setTimeout(() => { ...; process.exit(1); }, graceMs);
    if (graceTimer.unref) graceTimer.unref();
    try { cleanup(); } catch (e) { ... }
}
...
return { stage, install, isShuttingDown: () => shuttingDown };
```
The rejection handler checks `isShuttingDown()` itself and only logs on repeats (RESEARCH Pitfall 2). `cleanup()` is synchronous today; D-12 needs it to await the in-flight-buy registry inside `graceMs`. Install in `startMultiChainBot`, not `src/main.ts`; add `.catch(escalateStartupFailure)` at the un-awaited start in `src/main.ts`.

**Crash test analog:** `test/realpath/triage/fixtures/crashRun.ts:35-50` (`CORRECT`, `exitedWith`, `CHILD_TIMEOUT_MS`), children `unhandledRejectionCrash.ts`, `bundleWaitCrash.ts` (AUD-TX-009), `hostHeaderCrash.ts` (AUD-API-008). Add `process.listenerCount('unhandledRejection')` assertion for AC-19.

---

### `src/utils/dbSchema.ts` versions 8+ (migration)

**Analog:** itself. Bump `export const CURRENT_SCHEMA_VERSION = 7;` (line 11) once per version step; each step gets its own `if (version < N)` block.

**Additive step pattern** (v7, lines 205-213) — use for new columns (owner, probe amount, breaker, evidence):
```typescript
db.transaction(() => {
    const columns = db.prepare("PRAGMA table_info('exit_state')").all() as Array<{ name: string }>;
    const hasCol = columns.some(c => c.name === 'exit_failure_count');
    if (!hasCol) {
        db.exec(`ALTER TABLE exit_state ADD COLUMN exit_failure_count INTEGER NOT NULL DEFAULT 0`);
        db.exec(`ALTER TABLE exit_state ADD COLUMN exit_status TEXT`);
    }
})();
logger.info('Added exit_failure_count + exit_status columns to exit_state (schema version 7)');
```

**New table pattern** (v5/v6, lines 113-136, 155-174): `CREATE TABLE IF NOT EXISTS`, `COLLATE NOCASE` on addresses, `FOREIGN KEY (trade_id) REFERENCES trades(id)`, single-row tables use `CHECK(id = 1)` + `INSERT OR IGNORE`. Use for `buy_intents` (D-12), breaker state (D-43), dry-run evidence (D-45), db owner (D-08).

**Table rebuild pattern** (v3, lines 67-91) — needed for `exit_state.entry_price REAL NOT NULL` → nullable (D-29). Wrap in `db.transaction` (v3 did not; v6/v7 did — follow v6/v7). Data migrations (D-21 wei units, D-23 `failed`→`pending` for held rows) go in their own version so each stays revertible.

**Line 216** `db.pragma(\`user_version = ${CURRENT_SCHEMA_VERSION}\`)` runs unconditionally — this is the D-54 write. Guard it (`if (version < CURRENT_SCHEMA_VERSION)`) and never call `migrateSchema` from the preflight path.

**Test analog:** `test/realpath/migrations/migrations.golden.test.ts` (imports `migrateSchema` from `dbSchema.ts`, never `db.ts`, lines 7-9, 32; fixture `fixtures/schema-v7.json`) — add `schema-v8.json`… recorded in `behavior:` commits; older-build refusal is `src/utils/dbPath.ts:240-242`.

---

### `src/utils/db.ts` pragmas and D-54 no-write open

**Analog:** itself, lines 28-42:
```typescript
const db = openGuardedDb(DB_PATH, { vitest, current: CURRENT_SCHEMA_VERSION });
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');     // ← D-12 / AUD-DB-021: FULL
db.pragma('busy_timeout = 5000');
migrateSchema(db);
```
Everything runs at import; `src/preflight.ts:49` imports `getAntirugDryRunStarted, getStaleTradesQuery` from `./utils/db`, which is how preflight writes the live DB. D-54: preflight must not import `./utils/db`; it reads through a read-only open.

**Read-only open analog** — `src/utils/dbPath.ts:148-158`:
```typescript
function readSchemaFacts(p: string): SchemaFacts {
    const db = new Database(p, { readonly: true, fileMustExist: true, timeout: 5000 });
    try {
        return { userVersion: db.pragma('user_version', { simple: true }) as number, ... };
    } finally { db.close(); }
}
```
A read-only open of a WAL file still touches `-shm` (lines 160-165 comment), so the preflight reader must go through the copy path (`readSchemaFactsNoTouch`, lines 178-200, with the D-51 relocation) and report "schema upgrade pending: N → CURRENT" instead of migrating. Prove with `scripts/verify-prod-untouched.ts` (byte-hash of `data/` before/after).

**Separate upgrade step:** new script analog `scripts/db-init.ts` (shares `migrateSchema`) + `scripts/backup-state.ts` (fresh backup first).

---

### `src/utils/dbPath.ts:178-200` probe copy beside the DB (D-51)

**Analog:** itself:
```typescript
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-db-probe-'));   // → path.dirname(p)
try {
    const copy = path.join(dir, 'probe.db');
    fs.copyFileSync(p, copy);
    if (fs.existsSync(`${p}-wal`)) fs.copyFileSync(`${p}-wal`, `${copy}-wal`);
    return readSchemaFacts(copy);
} catch (err) { ... } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { }
}
```
Add a sweep of leftover `csb-db-probe-*` folders in `path.dirname(p)` before the probe (AC-65). Kill-point test: railed child via `spawnRailedChild` as in `crashRun.ts`.

---

### `src/utils/processLock.ts` machine-wide path (D-07)

**Analog:** itself. Replace lines 76-87:
```typescript
export function defaultLockDir(): string {
    const home = os.homedir();
    if (process.platform === 'win32') {
        return path.join(home, 'AppData', 'Local', 'crypto-snipe-bot', 'locks');
    }
    return path.join(home, '.local', 'state', 'crypto-snipe-bot', 'locks');
}
```
with constants (`C:\ProgramData\crypto-snipe-bot\locks`; Linux `/run/lock/crypto-snipe-bot`; macOS `/Users/Shared/crypto-snipe-bot/locks`), reading no env var and no `os.homedir()`. Extend `mechanismError` (lines 129-137) with an EACCES/EPERM/`SQLITE_READONLY`/`SQLITE_CANTOPEN` message keeping code `PROCESS_LOCK_MECHANISM`. Fix the header comment lines 28-29 and the JSDoc at 76-80. Mechanism (`openExclusiveOnce`, pin at 194-195) unchanged. Existing test analog: `test/realpath/triage/fixtures/AUD-TX-003-second-launch.ts`.

---

### Shared numeric env parser (`src/config.ts`, D-19/D-20/D-22)

**Closest analog** — `src/utils/mevStrategies/flashbots.ts:55-64`:
```typescript
function parsePositiveIntClamped(raw: string | undefined, fallback: number, min: number, max: number): number {
  let n = fallback;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) n = parsed;
  }
  ...
}
```
Copy the empty-means-default test (`raw === undefined || raw.trim() === ''`). Do **not** copy the fail-open parts: `parseInt('10abc')` = 10, bad values silently fall back, out-of-range is clamped. The new parser uses a full-string regex, throws an error naming the key and range, and boot refuses. Sibling fail-open copies to retire: `src/bot.ts:334-344`, `src/exitEngine.ts:436-449, :595`, `src/preflight.ts:289-300`, `src/config.ts:291-303`.

**Consumers:** `src/riskManager.ts:28-31`, `src/api/routes/risk.ts:80-82` (ask the risk manager instead), `src/api/routes/chains.ts:88-90`. New keys must land in both `.env.example` and `test/.env.test` (`test/unit/rails/envExampleSync.test.ts:38`).

---

### `scripts/revert-proof.ts` (new CLI)

**Analogs:**
- CLI and child-run model: `scripts/verify-prod-untouched.ts` lines 1-40 (header usage block with Node 22.16.0 invocation, `--self-test`, child run with `process.execPath`, no shell for `node`).
- Cited-ID matching: `scripts/check-commit-taxonomy.ts:84-91`:
```typescript
const CITED_ID_RE = /(?<![A-Za-z0-9_-])(AUD-[A-Z][A-Z0-9]*-\d{3}|OD-[1-9]\d*)(?![A-Za-z0-9_-])/g;
```
and the `behavior:` subject test at line 84. Reuse (import) rather than re-declare so both tools agree.
- Usage header convention: `scripts/backup-state.ts:22-40` / `scripts/forensic-db.ts:7-12` (`PATH="$N22:$PATH" node node_modules/ts-node/dist/bin.js scripts/<x>.ts ...`, exit codes listed).

---

### `fixedBug` helper + knownBug → GREEN conversion (AC-68)

**Analog:** `test/realpath/harness/knownBug.ts`.
- Reuse usage validation lines 95-108 (`ID_RE`, `CLAIM_RE`, duplicate-claim check) and `toStored` (74-83).
- The one assertion becomes: `expect(spec.actual, \`${id} ${claim}: correct behavior\`).toStrictEqual(spec.correct)`, modelled on line 113.
- Record on `ctx.task.meta.fixedClaims` — extend the `declare module 'vitest'` block at 45-49.
- `check.ts` treats `KNOWN_BUG_DECL_FILE = 'test/realpath/harness/knownBug.ts'` (line 360) as the only declaring file; if `fixedBug` goes in a new file, add a matching constant.

**Conversion example:** `test/realpath/triage/AUD-TX-001.test.ts:98-117`. The `knownBug(...)` call (98-105) becomes `fixedBug(ctx, 'AUD-TX-001', { claim: 'nested-acquire-never-settles', correct: {...}, actual: {...} })` with `correct` made stricter per D-02 (outer call rejects with the typed re-entrancy error). Lines 107-117 pin the buggy shape (`settledInWindow` false, `outer.outcome()` pending, no warn logs) and each must be replaced with its correct counterpart in the same commit (e.g. `outer.outcome() === 'rejected'`, a warn/error log with dotted `op`, third op started), listed in the commit body. The control test (120-136) stays. Add the `closes-finding: AUD-TX-001` marker line.

---

### `.planning/audit/tools/check.ts --stage phase24`

**Analog:** itself.
- Stage enum lines 113-114: add `'phase24'` to `Stage` and `STAGES`; update usage strings at 1428-1429 and the error at 1435.
- Population loader lines 571-593 `triagePopulation`: copy for `phase24Population` reading a new `PHASE24_POPULATION_REL = 'inputs/phase24-population.json'` (add next to line 361), keeping the sorted/unique/count checks and adding `group` and `removals` (each removal must cite a ruling).
- Per-ID rule loop modelled on lines 700-705 (`for (const id of pop.ids) { const F = R.fById.get(id); ... R.r.add(...) }`), with outcomes per AC-01..07: `fixed` + R2 proof file present, `NOT-A-BUG` + evidence (+ ruling for S0/S1 via `RULING_SEVERITIES`, line 365), `duplicate_of` a closed entry, or escalation reference.
- Wiring: call next to `checkTriage(R)` at line 1401, only when `stage === 'phase24'`.
- Self-test harness: `runCheckIn` at 1790 and the numbered cases (e.g. case 18 at 2029-2039) — add phase24 cases.

### `.planning/audit/inputs/phase24-population.json`

**Analog:** `.planning/audit/inputs/triage-population.json` lines 1-4: `{ "frozen_at_sha": "<40-hex>", "count": N, "ids": [sorted], "severity_at_freeze": {...} }`; add `group` map and `removals: []`.

---

### Real-DB-copy migration check (R9)

**Analogs:**
- `scripts/forensic-db.ts` header lines 12-31: copy `bot.db`, `-wal`, `-shm` from a **backup folder** (never `data/`) as raw bytes into temp folder E, then into W; only W is opened by SQLite, read-write so WAL recovers. For R9, open W, run `migrateSchema`, then assert row counts, units, statuses, `dex_name` presence (D-37), open positions (D-30).
- `scripts/backup-state.ts --verify <folder>` (header line 22) at the start (AC-56).
- `test/realpath/migrations/migrations.golden.test.ts` for schema comparison helpers (`describeSchema`).
- Wrap in `scripts/verify-prod-untouched.ts`.

---

### D-55 V3 rug fixture

**Analog:** `test/fork/fixtures/rugs/eth-v2-horse.json` (filled: `pairAddress`, `lpAddBlock` 18401564, `lpRemovalBlock` 18401609, `lpRemovalTxHash`, `forkBlockNumber` = `lpRemovalBlock - 1`, `discoveredVia`, `discoveredOn`, `notes`). Field set for V3 comes from `eth-v3-CANDIDATE.json` (`poolAddress`, `feeTier`, `swapRouterAddress`, `quoterAddress`, `nonfungiblePositionManager`, `removalTxHash`, `destinationOnBurn`, `destinationOnCollect`, `bugPattern: "v3-decrease-liquidity-then-collect"`). Update `test/fork/fixtures/rugs/README.md` backfill tracker. Archive-RPC lookups are operator-run.

### Fork replays (OD-14, UFV-01..09)

**Analog to copy:** `test/fork/deliberateBuyReplay.fork.test.ts:252-261`:
```typescript
const forkBlock = fixture.settledForkBlock ?? fixture.forkBlockNumber;
expect(forkBlock, 'LADYS fixture must carry a resolved fork pin').not.toBeNull();
await provider.send('hardhat_reset', [{ forking: { jsonRpcUrl: FORK_RPC, blockNumber: forkBlock } }]);
await provider.send('hardhat_setBalance', [wallet.address, '0x' + ethers.parseEther('1000000').toString(16)]);
await provider.send('evm_setIntervalMining', [500]);
```
**Anti-analog (do not copy):** `test/fork/antiRugDetector.fork.test.ts:785-797` catches a failed `hardhat_reset` and `return`s ("— skipping"); AC-52 requires a failure.

## Shared Patterns

### Typed errors with codes
**Source:** `src/utils/processLock.ts:47-57`. **Apply to:** nonce lock errors, floor refusal (`FloorRefused`), env parse errors, DB preflight refusal. Existing DB refusal style: `src/utils/dbPath.ts:230-242` (`refusal('DB_REFUSED_…', 'DB_REFUSED_…: … at ${abs} …')`).

### Bounded awaits
**Source:** `src/utils/withTimeout.ts:35-56`. **Apply to:** D-04 waits, D-33 quote bound, Flashbots own block wait replacing `bundle.wait()`, notifier timeout.

### Migration step shape
**Source:** `src/utils/dbSchema.ts:205-213`. **Apply to:** every version 8+.

### Real-path RED/GREEN test shape
**Source:** `test/realpath/triage/AUD-TX-001.test.ts` (header comment explaining measured window, `createScenario`, `expectStillPending`, `stepUntil`, `recordedLogs`, `recordedAlerts` from `test/realpath/harness/*`, plus a control `it`). **Apply to:** every new candidate-triage test (W0-3) and every conversion.

### Railed child processes
**Source:** `test/realpath/triage/fixtures/crashRun.ts` (only through `spawnRailedChild`, classify/actualOf). **Apply to:** AC-19/20/25/26/33/65 and D-54 preflight no-write proof.

### Commit gate
**Source:** `scripts/check-commit-taxonomy.ts:84-91, :372-376`. Every fix is a `behavior:` commit citing `AUD-…`/`OD-…` IDs present in its own tree.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| AsyncLocalStorage holder tracking + priority lane inside `nonceAuthority.ts` | utility | event-driven | No `AsyncLocalStorage` use anywhere in `src/`; follow RESEARCH Pattern 1 sketch and Node docs |
| Boot intent reconciliation against chain (receipts, nonce, balance) | service | request-response | No boot-time chain reconciler exists; closest chain-truth logic is the nonce-advanced branch in `src/utils/mevStrategies/reconciliation.ts:454-633` and the exit balance-truth handling (D-PERSIST-FAILED-HELD) — use RESEARCH Pattern 4 |

## Metadata

**Analog search scope:** `src/utils/`, `src/bot.ts`, `src/config.ts`, `src/riskManager.ts`, `src/preflight.ts`, `src/api/routes/`, `src/anti-rug/detector.ts`, `scripts/`, `test/realpath/{harness,triage,migrations}/`, `test/fork/`, `.planning/audit/{tools,inputs}/`
**Files scanned:** ~30
**Pattern extraction date:** 2026-11-13
