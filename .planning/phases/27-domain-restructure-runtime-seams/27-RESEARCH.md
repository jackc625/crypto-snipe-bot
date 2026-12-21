# Phase 27: Domain Restructure & Runtime Seams - Research

**Researched:** 2026-12-15
**Domain:** TypeScript/Node 26 ESM codebase restructure (pure moves, verbatim splits, function break-ups), runtime seams (explicit `init()`, single config module on zod 4, poll-loop guards, timer registry), static architecture gates (dependency-cruiser, size counters, AST bans)
**Confidence:** HIGH for measurements and tool behavior (all measured or probed on the live tree at `ea25ab33`); MEDIUM for the placement proposal and the money-path list (judgment, needs the D-10 and AC-15 checkpoints); several findings contradict SPEC/CONTEXT premises and are listed under Open Questions for the operator.

## Summary

The live tree at `ea25ab33` matches the SPEC Background exactly: 92 `src/` `.ts` files, 16 files over 400 code lines, 29 functions over 120 code lines (39 over 100), six over 400. No `src/` file changed since the SPEC's baseline `7ef48257`. A TypeScript-AST counter that counts every line a non-comment token touches, including a blank line inside a multi-line template, reproduces the SPEC's numbers to the line (including `dbSchema.ts` 512 and `migrateSchemaSteps` 417). ESLint's `max-lines` drops that blank line and gives 511/416. So the gate should be the AST counter, not stock ESLint.

The research found several things the SPEC/CONTEXT did not anticipate, and they shape the plan:
1. **Some single statements cannot be moved under 400 lines.** Besides the six >400-line functions, the `ChainWsOwner` class in `provider.ts` is one 583-line statement, and `REQUIRED_ENV_VARS` in `config.ts` is one 424-line statement. Verbatim moves cannot split them; they need refactor commits (the class) or the zod schema replacement split across files (the list).
2. **The logger is an import-time side effect.** `pino()` with its default destination registers a process `'exit'` listener when `logger.ts` loads (probed: 0 → 1). About 30 modules call `logger.child()` at load. AC-21 will fail on it, and AC-22's init list leaves it out.
3. **D-09's "no test file is edited" does not hold for tests that call `vi.resetModules()`.** 37 test or helper files call `vi.resetModules()` and re-import stateful modules. Each re-import gives a fresh, un-initialized module, which D-08's guard turns into a "used before init" throw. The real-path harness (`world.ts` `loadGraph`) and the env-recording generator (`envMatrix.test.ts`) both depend on import-time DB open and import-time env parsing.
4. **A fourth unguarded async loop exists:** the WebSocket health check in `provider.ts:866` (`() => void this.#checkStale(...)`, which awaits an HTTP head read).
5. **`process.getActiveResourcesInfo()` does not list unref'd timers** (probed). The bot has 20+ `.unref()` sites, so AC-41 needs a registry-side count as well.
6. **Static reachability cannot express AC-44's "snipe cannot reach public submission"** as written. Snipe handlers legitimately reach the exit engine's public-fallback sells through monitor arming.

**Primary recommendation:** Build the five mechanical tools first: the move codemod plus pure-move check, the split check (with D-04's await count), the AST size counter, the D-12 ban tests, and a depcruise wrapper that fails on zero modules. Then hold the D-10 checkpoint with the full placement table below and the matrix differences. Then move leaves-first. Hold the 400-line gate until the statement-level blockers (six functions, `ChainWsOwner`, the env list) are broken up. Bring the operator the Open Questions below at the D-10 checkpoint, because several of them change the init seam's shape.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Process (carried forward)
- **D-01 (carried from Phase 25 D-01 / Phase 26 D-01):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's "Order forced by the measurements" constraint (the 400-line check blocks only after the six functions over 400 lines are broken up; the function-size check blocks from the end of the decomposition wave; dependency-cruiser blocks once the matrix is approved), D-10's checkpoint position, and the full gate at the end of each wave. The ROADMAP's four waves are guidance, not a fixed split.
- **D-02 (carried from Phase 24 D-120 / Phase 25 D-02 / Phase 26 D-02):** No extra machinery beyond the SPEC's test-run economy. Each change runs its own tests, and the full gate runs once per wave. Each gate step uses the workflow's one agent. There are no per-commit full runs, no test matrices, no revert or redo proofs and no deliberate-break or mutation checks. Cutting machinery never cuts scope.

#### Lock-safe helpers (operator, 2026-12-15)
- **D-03 (NAC-5 mechanism):** A helper extracted from a money-path function proves it runs under its caller's lock in two ways: a lock token and an import fence. Operator's answer: "Token + fence (Recommended)".
  - **Token:** `withNonceLock` (`src/utils/nonceAuthority.ts:913`) passes its `op` a "nonce lock held" value. Acquiring the sell lock yields a "sell lock held" value. Today `tryAcquireSellLock` (`src/utils/exitManager.ts:69`) returns a boolean, and its hand-off path (`SellLockRelease` `'handed-off'`) must pass the token to the new holder. Each extracted helper that runs under a lock takes the matching token as a parameter, so the blocking TypeScript 7 check refuses any call that doesn't hold the lock.
  - At run time the token is one extra argument: no new check and no new throw. A run-time `sellLockHolder()` assertion was rejected. It would add a throw path in the middle of a sell, and the lock hand-off could make it misfire.
  - The 20 existing `withNonceLock` callers stay unchanged, because a callback that ignores the argument still type-checks. The token change to `nonceAuthority` and `exitManager` lands in its own refactor commit before the first money-path break-up. It keeps `nonceAuthority`'s module identity (D-NONCE-AUTHORITY-ALL), and the census stays at ≥ 17 sites with the unlocked list unchanged.
  - **Fence:** helpers live in a private module next to their caller. A dependency-cruiser rule at severity error lets only the caller's module import it. The rule is part of the matrix approved under D-10, as a pattern (for example "a `*.steps.ts`-style helper module is importable only by its sibling"), so helper modules created later in the decomposition fall under an already-approved rule. Like every AC-44 rule, it is shown failing on a fixture (AC-45).
  - A money-path helper that doesn't run under a lock (for example a buy decision) gets the fence only. The AC-15 money-path list names, for each function, which lock its helpers need.
  - Review still checks that no token is stored and reused after its lock is released; no tool checks that.
  - **Reversibility:** costly. Undoing it re-touches the lock modules' signatures and every extracted helper's parameters and imports.
- **D-04 (AC-18 await rule):** The await rule is checked by review plus a mechanical await count. Operator's answer: "Review + await count (Recommended)".
  - For each money-path break-up commit, the split check (built in this phase) counts `await` expressions in the original function and in the caller plus its extracted helpers. The totals must differ by exactly the number of awaited helper calls added.
  - It runs per commit with the split check, so there is no extra test run, and its output goes in the plan SUMMARY.
  - Review still judges meaning. Lock scope is proven by D-03's token, so review need not count lock scopes by eye.

#### Config module (operator, 2026-12-15)
- **D-05 (OD-63 schema base):** The one typed schema is built on zod 4. Operator's answer: "zod 4 library". Claude's recommendation was to extend `src/utils/envNumber.ts`'s in-house specs; the operator chose zod.
  - zod becomes a direct runtime dependency of the bot (version: D-07).
  - Every existing spec value carries into the zod schema unchanged: `ENV_NUMBER_SPECS`, `CHAIN_ENV_NUMBER_SPECS` with their per-chain defaults, `ENV_RULE_KEYS` with `requiredWhen`, `CROSS_KEY_RULES` and the global cross-key rules, `maxDecimals`, `integer`, `allowZero`, `unit`, `description` and `isSecretSettingName`. Defaults and ranges don't change (NAC-7).
  - D-19's empty handling (unset, `''` and whitespace-only mean "use the default") is written explicitly per field type. zod's `z.coerce.number()` turns `''` into 0, so bare coercion is not used for it.
  - Boot validation, the env list and the `.env.example` check come from the schema (AC-27). The existing sync tests (`test/unit/envExampleSpecs.test.ts`, `test/unit/envExampleReadSync.test.ts`) read it.
  - zod's `reportInput` stays at its default (off). zod's docs say input data is omitted from issues by default "to prevent unintentional logging of potentially sensitive input data", which supports NAC-8.
  - The 136 env recordings compare equal except in `behavior:` commits citing OD-63 (AC-32).
  - **Reversibility:** costly. Every key's definition and boot validation run through the schema, so changing its base later re-touches every key and re-proves the env recordings.
- **D-06 (refusal text):** A malformed value's refusal keeps today's exact text. Operator's answer: "Keep today's text (Recommended)".
  - Each field's zod `error` function reproduces today's message: the key name, the unit and the range wording that `EnvNumberError`, `EnvRuleError` and the cross-key rules produce today. The messages come from shared builder helpers, not per-key literals.
  - So malformed-value recordings stay equal, and OD-63 `behavior:` commits change only which inputs are refused and the RPC alias rule.
- **D-07 (zod version):** zod 4.6.7, pinned exactly (no `^`), in `dependencies`. Operator's answer: "Approve 4.6.7 exact (Recommended)".
  - Facts (2026-12-15): 4.6.7 is the latest release (published 2026-10-12), has zero runtime dependencies, and is already in `node_modules` through knip → `formatly` (`^4.2.0`).
  - Exactly this version is installed, with no stop. A different version needs a new approval (same rule as Phase 26 D-18).

#### init() seam shape (operator, 2026-12-15)
- **D-08 (module state + guard):** Each stateful module keeps its state unset until its `init()` runs. Operator's answer: "Module state + guard (Recommended)".
  - For example `db.ts` holds `let db = null`, and its init opens the guarded database (today's `openGuardedDb` refusals first), runs the pragmas and prepares statements.
  - Exports read state through a guard that throws a named error before `init()` (AC-23). A second `init()` throws a named error (AC-24).
  - Call sites and money-path function signatures stay unchanged, and `registerSingleton` stays the only import-time action.
  - This follows ARCHITECTURE.md Patterns 1, 2 and 5.
  - A context object passed down from `app/main.ts` was rejected. It would rewrite every money-path signature, which is far more behavior risk than the phase allows, and it overlaps Phase 28's test rewrite.
  - **Reversibility:** costly. The seam shape decides how 20+ importers of `db.ts` and every scripts entry reach state.
- **D-09 (tests and init):** Tests get initialized modules from a shared Vitest setup. Operator's answer: "Shared Vitest setup (Recommended)".
  - Each project's setup file registers a `beforeAll` that inits a fresh temp test database per test file, the way `resolveDbPath`'s Vitest branch (`src/utils/dbPath.ts:34`) does today. Today's Vitest exception in `db.ts` (a missing, empty or version-0 file is a fresh test database, created and migrated) moves into that init path.
  - Test files that drive `init()` themselves opt out, for example a boot test going through `app/main`, or tests of AC-23 and AC-24.
  - No test file is edited for this, so AC-47 (invariant tests change only in import and `vi.mock` specifiers, only in move commits) holds as written.
  - The researcher confirms four things:
    1. The `beforeAll` runs after the test file's hoisted `vi.mock` calls, so what each test sees is unchanged.
    2. A test that mocks the DB module (a mock has no real `init`) is handled.
    3. The opt-out mechanism.
    4. The ordering against `test/realpath/harness/setup.ts` and `test/rails/setup.cjs`.
  - A Vitest-only lazy auto-init was rejected. It is a fallback to implicit init (D-ROLLBACK), and AC-23 would go untested.
  - 211 test files import `db`, `riskManager`, `exitEngine` or `bot` today (grep, 2026-12-15).

#### Placement and matrix timing (operator, 2026-12-15)
- **D-10 (AC-43 checkpoint position):** The SPEC's single matrix checkpoint comes before the first move. Operator's answer: "Before first move (Recommended)".
  - It covers every current `src/` file mapped to its domain, the planned split modules, the helper-fence pattern (D-03), and the matrix from ARCHITECTURE.md §4.1 with each difference and its reason.
  - ARCHITECTURE.md §3 (2026-11-06) places most of the original files. About 30 files added since have no place yet, among them `txSettle`, `exitBudget`, `privateApproval`, `walletNonceScan`, `lockShare`, `exitAbort`, `emergencyJob`, `circuitBreaker`, `chainStop`, `twoStageShutdown`, `processLock`, `singleton`, `directEntry`, `nodeFloor`, `envNumber`, `loadEnv`, `dbPath`, `dbSchema`, `dbUpgrade` and `redact`. The planner re-measures with the live tree.
  - Files move once, into approved places.
  - If a later split or break-up needs an edge the approved matrix forbids, the executor stops and brings that edge to the operator. It does not reshape code silently and does not add a path exception (NAC-4). AC-43's "one checkpoint" is the normal case, and an unforeseen-edge stop rules on that edge only.
  - **Reversibility:** costly. Re-placing files after the moves means a second round of pure-move commits and specifier updates.
- **D-11 (test layout):** Test files stay where they are. Only import specifiers, `vi.mock` specifiers and child-process paths change. Operator's answer: "Leave tests in place (Recommended)".
  - Test reorganization belongs to Phase 28's rewrite.
  - Recording paths, `check:recordings-compared` and the AC-37 test allow-list keep their paths.

#### Ban enforcement (operator, 2026-12-15)
- **D-12:** Three bans are enforced by unit-project tests that parse `src/` with the TypeScript compiler API (the TS 6 alias, as the signing census does), not by a regex. Operator's answer: "AST unit tests (Recommended)".
  - The bans: AC-40 (no bare `setTimeout`/`setInterval` outside the registry module), AC-26 (`process.env` only under `src/config/`, and no `process.env.X!` anywhere outside it) and AC-36 (no `setInterval` with an async callback and no in-flight guard).
  - CI already blocks on `test:unit`, so they block from the commit they land in. No new CI step is added, and the SPEC's three-step CI scope is unchanged.
  - They catch `globalThis.setTimeout`, aliases, `timers/promises` and `setImmediate` forms. Each has a non-empty-scan guard, as the census and `test/unit/ethersV5PatternsAbsent.test.ts` do.
  - Precedent: `test/unit/codeQuality.test.ts` (INFRA-01, whole-`src/` scan in the unit project). The researcher confirms that the AC-37 standing gate (no test reads a named `src/` file) accepts a whole-tree scan, as it does for that precedent.
  - Note: ARCHITECTURE.md R-ENV also allowed `chain/registry.ts` to read `process.env`. The SPEC (AC-26) tightened that to `src/config/` only.

#### Mid-phase bugs (operator, 2026-12-15)
- **D-13 (carried from Phase 26 D-11, with fixes before the fork run):** Operator's answer: "Carry D-11, before fork (Recommended)".
  - **Capital bugs** stay D-STOP-THE-LINE (NAC-2): escalated at once, never fixed inside a move, split or break-up commit. One may spawn a decimal phase.
  - **During the phase:** for a non-capital bug in `src/`, the executor records a finding with an ID and a committed test that proves the bug, following the project's RED-proof convention so the suite stays green. Then it continues, with no stop and no grading question.
  - **After the final wave gate:** the findings go to the operator in one batch. For each card the operator rules either:
    - fix it now, in its own `behavior(27-findings)` commit citing the card, test first; or
    - assign it to a later phase.
  - After any fix lands, the gate runs once more.
  - All of this comes **before** the operator fork run, so one fork run covers the final code commit (AC-50).
  - This amends AC-10 and the SPEC Constraints "Behavior" line. Allowed `behavior:` commits are those citing OD-63, the poll-overlap ruling or AUD-API-012, plus operator-ruled `behavior(27-findings)` commits each citing its card. None is ever inside a move, split or break-up commit.
  - **Reversibility:** reversible.

### Claude's Discretion
- The config accessor style (for example one typed `get('KEY')` that reads and parses `process.env` on every call) and the shape for chain-prefixed keys. Bound: AC-30 (a per-call key stays per-call; boot-time reads move into `init()`; precedence shell → `.env` → default; `.env` loads once).
- The init order, and whether the bot and the scripts share one init sequence. Bound: NAC-6 (single-instance lock before anything stateful, carried from `test/unit/mainEntry.test.ts`), AC-25 (preflight reads a probe copy and never migrates) and today's boot order (AUD-BUY-038 pins).
- How the pure-move and split checks are built: an AST statement-hash multiset with counts, a comment-text multiset, D-04's await count, how a commit is classified as move or split alongside `check:commits`, and where they live (the `scripts/check-*.ts` pattern).
- The size-check implementation. The SPEC's numbers were measured with ESLint `max-lines` / `max-lines-per-function` using `skipComments` and `skipBlankLines`. The gate must count the way AC-11 and AC-13 define, and the planner states how a blank line inside a multi-line template is counted, so the gate and the SPEC's measurement agree.
- How a money-path function's closures that share mutable state are split (a per-call state object or parameters and return values), within AC-17, AC-18, D-03 and D-04.
- The disposables registry API and location. ARCHITECTURE.md §6.2 suggests `infra/concurrency/timerRegistry` plus an `app` lifecycle. Bound: AC-40 to AC-42.
- How the dashboard broadcast reads the exit monitor's latest price (AUD-API-012) within the approved matrix (`api/` is a leaf; §4.1 lets it import the `exit` barrel).
- The order of moves inside the planner's waves.

### Traceability edits this phase makes
- `27-SPEC.md`:
  - AC-10 and the Constraints "Behavior" line: D-13 adds operator-ruled `behavior(27-findings)` commits, each citing its card.
  - AC-43: D-10 places the single matrix checkpoint before the first move, with an operator stop for an unforeseen forbidden edge.
- ROADMAP Operator Decision Index: the OD-12 row is ruled "decompose" (SPEC). The OD-63 card is recorded decided (option `typed-schema`; implementation per D-05 to D-07).
- `package.json`: `zod` 4.6.7, exact, in `dependencies` (D-07).

### Deferred Ideas (OUT OF SCOPE)
None. The discussion stayed within phase scope.

(SPEC "Out of scope" also binds: `strictTypeChecked` burn-down, mock-test rewrite and coverage floors (Phase 28); other S2–S4 findings, relay client, dashboard upgrade, scripts audit, `LOG_LEVEL` from `.env` / OD-10 (Phase 29); comment file:line edits (Phase 31); Ctrl+C proof re-run; re-fixing AUD-BUY-038 / AUD-ANTIRUG-007; any env default/range, trading threshold or DB schema change (stays v18); Hardhat/contracts (Phase 30); extra CI gates and docs rewrite (Phase 31).)
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| STRUCT-01 | `src/` organized by the 13 domains; `src/utils/` gone | Full 92-file placement proposal (§Placement Proposal); move codemod + pure-move check (§Pattern 1) |
| STRUCT-02 | Oversized files split; no `src/` file > 400 lines (comments excluded) | Live measurements (16 files); AST counter reproducing SPEC numbers (§Pattern 4); statement-level blockers (`ChainWsOwner` 583, `REQUIRED_ENV_VARS` 424, six functions) (§Pitfall 1) |
| STRUCT-03 | Pure-move then split commits, zero decision-trace diff, importers + `vi.mock` updated same commit, no shims | Pure-move and split check design (§Patterns 1–2); hard-coded paths in gate scripts (§Pitfall 5); prettier reflow (§Pitfall 3); `import.meta` hazards (§Pitfall 6) |
| STRUCT-04 | Only `app/main.ts` starts anything; explicit `init()` | Full import-time effect inventory (§Live Measurements 4); logger finding; D-09 four confirmations; delegate-statement pattern (§Pattern 5) |
| STRUCT-05 | dependency-cruiser: matrix, no cycles, signer rule, snipe-no-public, api leaf | depcruise rule shapes verified (type-only, reachable, `$1` groups), zero-module exit 0 probed (§Pattern 7); matrix differences (§Placement Proposal); R-PRIVATE-SNIPE definitional gap (Open Q4) |
| STRUCT-06 | Functions decomposed; money-path under OD-12 | 29-function list with draft money-path/lock classification (§Money-Path List Draft); D-03 token/fence shapes (§Pattern 8); D-04 await count (§Pattern 2) |
| QUAL-04 | Single validated config module is the only `process.env` reader | 21 `src/` files + 23 scripts reference `process.env` (AST); 9 `process.env.X!` sites; zod 4.6.7 behaviors probed (§Pattern 6); env-recording generator dependency (§Pitfall 9) |
| QUAL-05 | Poll loops cannot overlap; disposables registry owns every timer | 18 timer files / 41 call sites inventoried; 4 unguarded async loops (one beyond the SPEC); `getActiveResourcesInfo` unref blind spot; fake-timer compatibility (§Pattern 9, §Pitfalls 10–12) |
</phase_requirements>

## Project Constraints (operator rules; no CLAUDE.md in repo)

The repo has no `./CLAUDE.md` or `.claude/skills/`. The user's global CLAUDE.md only covers graphify. These operator rules come from the orchestrator prompt and memory, and they bind the plan:
- Run Node only as `.nvmrc` 26.15.0 by absolute path: `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH";`. Never `nvm use`.
- Never boot the bot to "test" (`src/main.ts`/`src/bot.ts`, later `src/app/main.ts`). Use read-only checks only: tests, `npm run check:smoke`, `npm run preflight` (read-only). DB upgrades only via `npm run db:upgrade`.
- `.planning/intel/` exports are unreliable. Verify symbols with the TS parser or grep. Refresh intel/codebase maps after the phase (docs commits go straight to `main` when on main).
- Test-run economy (D-02): one agent per gate step, no per-commit full runs, matrices, revert proofs or mutation checks. Before each agent spawn, state the estimated tokens and minutes.
- Every operator-run command is one line (chain with `&&`/`;`). Walk checkpoints one step at a time, naming UI items as they appear on screen.
- Confirmed capital-safety findings that falsify a decision's premise are re-surfaced to the operator, never auto-deferred (D-STOP-THE-LINE).
- Never amend GSD-tool commits to add trailers. Push everything once at ship.

## Architectural Responsibility Map

The "tiers" here are the 13 domains. This is a single-process Node service with no browser or SSR tier.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Reading `process.env`, `.env` load, schema validation | `config/` | — | AC-26: only reader of `process.env`; the bottom layer, importing nothing in `src/` (see matrix difference M1) |
| DB connection, migrations, statements, logger, notifier, broadcast, timers registry, locks | `infra/` | `config/` (values) | Leaf services, stateful behind `init()` |
| Chain templates, registry, contexts, chain-stop state, position identity | `chain/` | `infra/` | Runtime chain model shared by every trading domain |
| Honeypot, token-safety providers, liquidity checks | `safety/` | `chain/` | Pre-buy gates |
| Risk limits, affordability, wallet floor | `risk/` | `submission/` (gas math/types only) | Runtime money gates, not ops |
| Signing/submitting/settling transactions, MEV strategies | `submission/` | `infra/concurrency` (nonce lock) | One layer under both buy and sell |
| Exit monitoring and sells | `exit/` | `anti-rug/registry` only | Sell side |
| Anti-rug detection and escape | `anti-rug/` | `exit/` (narrow) | Detection that triggers sells |
| Buy pipelines, intent reconciliation, arming | `execution/` | `exit`/`anti-rug` barrels | Buy side |
| DEX listeners, HTTP poller, Telegram/alpha inputs | `detection/` | `execution` barrel | Event wiring only |
| Preflight checks/runner | `ops/` | — | Used by `app/` and `scripts/` |
| Dashboard HTTP/WS | `api/` | `exit`/`anti-rug` barrels | Leaf; imported only by `app/` |
| Boot, init order, resume, intervals, shutdown, watchdog | `app/` | everything | The only module whose import starts anything |

## Live Measurements (re-measured 2026-12-15 at `ea25ab33`)

All counts below come from a TypeScript-AST counter run this session, which matches the SPEC's ESLint figures except where noted. [VERIFIED: TS 6 compiler-API scan + ESLint 10.17 `max-lines`/`max-lines-per-function` run over `src/`]

### 1. Files over 400 code lines (16; the SPEC list is still exact)

`bot.ts` 4697 · `exitEngine.ts` 4534 · `anti-rug/detector.ts` 2244 · `utils/mevStrategies/reconciliation.ts` 1152 · `utils/db.ts` 1051 · `utils/envNumber.ts` 932 · `utils/txSettle.ts` 771 · `utils/provider.ts` 741 · `chainRegistry.ts` 692 · `preflight.ts` 644 · `utils/nonceAuthority.ts` 636 · `utils/dbSchema.ts` 512 (ESLint: 511) · `config.ts` 493 · `utils/mevStrategies/bloxroute.ts` 458 · `utils/mevStrategies/flashbots.ts` 438 · `utils/honeypot/bytecodeScan.ts` 413.

Near the limit: `riskManager.ts` 393 (adding an `init()` here could push it over), `utils/dbPath.ts` 360, `utils/processLock.ts` 286, `utils/mevStrategies/passthrough.ts` 266.

**Counting rule finding:** `dbSchema.ts` holds exactly one whitespace-only line inside a multi-line template literal (SQL). The AST counter counts it (512 / `migrateSchemaSteps` 417, the SPEC's numbers). ESLint `skipBlankLines` drops it (511 / 416), because it filters on `text.trim() !== ''` before it looks at tokens [VERIFIED: `node_modules/eslint/lib/rules/max-lines.js` read this session]. So the SPEC's measurement equals "count every line any non-comment token covers", which is also AC-11's wording ("lines inside a multi-line string or template" count). **Recommendation: a whitespace-only line inside a multi-line template or string counts as a code line.**

### 2. Functions over 120 code lines (29; exact SPEC match; 39 over 100)

| # | Function | File:line | Lines |
|---|----------|-----------|------:|
| 1 | `fullSellLocked` | exitEngine.ts:3424 | 722 |
| 2 | `settleUnderLock` | utils/txSettle.ts:306 | 619 |
| 3 | `submitWithReconciliation` | utils/mevStrategies/reconciliation.ts:1199 | 469 |
| 4 | `deliberateBuyBody` | bot.ts:1724 | 431 |
| 5 | `executePartialSell` | exitEngine.ts:5589 | 417 |
| 6 | `migrateSchemaSteps` | utils/dbSchema.ts:33 | 417 (ESLint 416) |
| 7 | `FlashbotsMevStrategy.sendTransaction` | utils/mevStrategies/flashbots.ts:201 | 323 |
| 8 | `snipeNewV3Pool` | bot.ts:2979 | 281 |
| 9 | `executePublicFallbackSell` | exitEngine.ts:1416 | 250 |
| 10 | `snipeNewPair` | bot.ts:2531 | 243 |
| 11 | `executePublicFallbackSellV3` | exitEngine.ts:1732 | 224 |
| 12 | `PassthroughMevStrategy.sendTransaction` | utils/mevStrategies/passthrough.ts:73 | 222 |
| 13 | `BloxrouteMevStrategy.sendTransaction` | utils/mevStrategies/bloxroute.ts:159 | 193 |
| 14 | `signAndSubmit` (arrow nested in #7) | utils/mevStrategies/flashbots.ts:409 | 184 |
| 15 | `chainRoutes` | api/routes/chains.ts:44 | 179 |
| 16 | `buildChainRegistry` | chainRegistry.ts:715 | 179 |
| 17 | `decideIntent` | bot.ts:4960 | 177 |
| 18 | `bootFromResume` | bot.ts:4580 | 161 |
| 19 | `controlRoutes` | api/routes/controls.ts:89 | 157 |
| 20 | `createHttpPoller` | bot.ts:3780 | 157 |
| 21 | `pollExitStrategy` | exitEngine.ts:6214 | 157 |
| 22 | `signAndSettle` (arrow nested in #12) | utils/mevStrategies/passthrough.ts:159 | 155 |
| 23 | `scheduleConfirmBlocksGate` | anti-rug/detector.ts:2882 | 146 |
| 24 | `BloxrouteMevStrategy.settleOpenNonce` | utils/mevStrategies/bloxroute.ts:491 | 143 |
| 25 | `decideExitAttempt` | exitEngine.ts:5049 | 137 |
| 26 | `delegatesOnlyToImplementationSlot` | utils/honeypot/bytecodeScan.ts:306 | 134 |
| 27 | `recordAttemptFromChain` | exitEngine.ts:4843 | 133 |
| 28 | `dispatchAntiRugExit` | anti-rug/exitTrigger.ts:205 | 124 |
| 29 | `tradeRoutes` | api/routes/trades.ts:44 | 121 |

Nested functions count inside their parent (AC-13), so breaking up #14 also shrinks #7, and #22 shrinks #12.

### 3. Statement-level blockers (single top-level statements a verbatim split cannot shrink)

Top-level declarations of 40+ code lines in the oversized files (full inventory in the scratch measurement; re-run the counter at plan time):
- **`ChainWsOwner` class, provider.ts:189: 583 lines, one statement.** None of its methods is over 120, so the function gate never forces a change, but the file gate does. The class must be decomposed in a refactor commit (for example into helper modules or collaborating classes) before `provider.ts` can get under 400. It sits in the WS reconnect path.
- **`REQUIRED_ENV_VARS`, config.ts:12: 424 lines, one array literal** (key name, `required`, `description`). It goes away when the zod schema replaces it (D-05), but key descriptions moving into the schema means **the schema itself must be spread over several files** (for example per area: chain, risk, exit, MEV, dashboard, telegram, tooling), merged in one `config/schema.ts` under 400.
- `ENV_NUMBER_SPECS` 314 and `CHAIN_ENV_NUMBER_SPECS` 216 (envNumber.ts): each fits alone.
- `CHAIN_TEMPLATES` 225 (chainRegistry.ts): fits alone.
- `BloxrouteMevStrategy` class 380 and `FlashbotsMevStrategy` class 350: each fits in its own file only if very little else stays with it. After breaking up `sendTransaction`/`settleOpenNonce` (rows 7, 13, 24), the helpers live in fenced sibling modules.
- `db.ts`'s `export { ... }` list is 70 lines. `db.ts` has **74 module-level `db.prepare`/`db.transaction` statements** and 12 exported functions [VERIFIED: grep count, db.ts].

### 4. Import-time effects (full AST inventory of top-level executable statements)

The SPEC/AC-22 init list (DB, `.env`, statements, `exitConfig`, session timer, `package.json`) is incomplete. Everything a module does at load today:

| Module | Import-time action | AC-21 effect? | Handling |
|--------|-------------------|---------------|----------|
| `utils/logger.ts:6` | `pino({ level: process.env.LOG_LEVEL \|\| 'info', ... })` | **Yes**: registers a process `'exit'` listener (probed 0→1, pino 10.4.0 default `buildSafeSonicBoom({ fd: process.stdout.fd \|\| 1 })` with `sync` unset); reads env outside `config/` | **Not in AC-22's list.** Needs an init (Open Q1) |
| ~30 modules | `const log = logger.child({ module: '...' })` | No (no write) | Stays. Works with a deferred root logger (§Pattern 5c) |
| `utils/db.ts:14-57` | `!!process.env.VITEST`, `resolveDbPath(process.env.DB_PATH...)`, mkdir, `openGuardedDb`, pragmas, test-DB migrate | Yes: file open/create | `initDb()` (D-08) |
| `utils/db.ts` | 74 prepared statements/transactions | Yes (needs open DB) | Prepared in `initDb()`. Delegates keep call sites (§Pattern 5b) |
| `config.ts:543` | `validateEnvVars()` → `logger.fatal` + `process.exit(1)` when a required key is missing | Yes: a log line and an exit in an empty env | Config `init()` |
| `config.ts:557-563` | `NETWORK` check → `logger.fatal` + `process.exit(1)` | Yes | Config `init()` (or removed with legacy `CONFIG`, AC-28) |
| `config.ts:582` | `CONFIG = { ... readEnvNumber(...) ... }`, `process.env.PRIVATE_KEY!` | env reads at load | Removed (AC-28, OD-63 `behavior:` commit) |
| `riskManager.ts:48` | `riskConfig = loadRiskConfig()` (5 env reads at load, can throw) | Throws on malformed env | Risk `init()` (boot-time read → init, AC-30) |
| `exitEngine.ts:257` | `export const exitConfig = buildExitConfig();` | env reads at load | Exit `init()` (AC-22), but it is an **exported const** read by `api/helpers/positions.ts` (§Pattern 5b) |
| `exitEngine.ts:5537` | `new ExitWorker()` (field initializers only, no timers) | No | Stays |
| `api/middleware/auth.ts:21-29` | `export const _sessionCleanupTimer = setInterval(...)` + `.unref()` | Yes: timer | Init (AC-22). The export name changes, so check importers |
| `api/routes/health.ts:23` | `JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf-8'))` | Yes: file read | Init with the repo-root resolver (AC-22, AUD-API-011) |
| `env/load.ts`, `env/loadLegacyLogOrder.ts` | `loadEnvOnce(...)` | Yes: env change, stderr line | Deleted. Entries call config init with the hold-back option |
| `guards/directEntry.ts:47` | `refuseIfDirectEntry(path.join(import.meta.dirname, '..', 'bot.ts'))` | May exit | Exists only to guard `bot.ts`. Delete with `bot.ts` (Open Q8) |
| `guards/nodeFloor.ts:34` | Node-version check, may write stderr and exit | Yes | Moves to `app/` (entry-only, exempt as `app/main.ts`'s dependency); see Pitfall 15 |
| `anti-rug/detector.ts:3565,3571` | `evaluateRugSignalsShim = evaluateRugSignals;` and `bindAntiRugArm(registerAntiRugPosition);` | No observable effect, but an "action" | AC-21 says `registerSingleton` is the only import-time action. `bindAntiRugArm` is a cross-module late binding (25-17 cycle break) that partial compositions rely on (Open Q9) |
| 6 modules | `registerSingleton(name, import.meta.filename, EPOCH)` | Allowed | Stays |
| `main.ts:304`, `bot.ts:7008` | `if (import.meta.main) {...}` | Only when run as program | Moves to `app/main.ts` |

### 5. `process.env` references (AST, code only)

- `src/`: **21 files** [VERIFIED: TS AST scan counting every `process.env` property-access node]: `chainRegistry` 16, `envNumber` 12, `config` 9, `preflight` 9, `notifier` 8, `telegramListener` 7, `env/loadEnv` 3, `api/server` 3, `redact` 3, `mev/flashbots` 3, `api/middleware/auth` 2, `db` 2, `exitBudget` 2, `mev/bloxroute` 2, `mev/reconciliation` 2, `txSettle` 2, `bot` 1, `exitEngine` 1, `main` 1, `logger` 1, `mev/passthrough` 1. (The SPEC's 23 came from a grep that included comments.) `envNumber.ts`'s 12 are mostly `env: NodeJS.ProcessEnv = process.env` default parameters, so the AC-26 ban must catch a bare `process.env` reference, not only `process.env.X`.
- `process.env.X!` in `src/`: 9 sites: `chainRegistry.ts:1017`, `config.ts:549,550,585`, `telegramListener.ts:149,150,151`, `mev/bloxroute.ts:120`, `mev/flashbots.ts:182`.
- `scripts/`: 23 files reference `process.env`. AC-31 sorts their reads into schema keys and tooling variables.

### 6. Timers and loops

- **18 files, 41 call sites** of `setTimeout`/`setInterval`/`setImmediate` (AST; no `globalThis.` forms, no `timers/promises` imports, no `AbortSignal.timeout`). `bot.ts` 15, `exitEngine.ts` 6, `provider.ts` 5, then `nonceAuthority`, `flashbots`, `boundedRequest`, `twoStageShutdown`, `detector` (2 each), and 9 files with 1.
- **20+ `.unref()` sites** (bot.ts ×8, exitEngine ×3, auth, twoStageShutdown grace timer, boundedRequest, exitWatchdog, bloxroute, flashbots, emergencyJob).
- `setInterval` sites:

| Site | Loop | Async work | Guard today |
|------|------|-----------|-------------|
| bot.ts:4478 | MEV health check (5 min) | `strategy.healthCheck()`, `sendCtxAlert` | **None** (SPEC R9) |
| bot.ts:4517 | Mid-run wallet check | `checkWalletBalance` → `httpProvider.getBalance`, pause write, alert | **None** (SPEC R9) |
| api/server.ts:189 | Dashboard broadcast (5 s) | `buildPositionsWithLivePrices` → `queryPrice` per position | **None** (SPEC R9, AUD-API-012) |
| **provider.ts:866** | **WS health check** (`staleMs`) | `() => void this.#checkStale(raw, gen, staleMs)`, which awaits `this.#readHead!()` (HTTP head) | **None. Not in the SPEC** (Open Q3) |
| provider.ts:836 | WS heartbeat | sync body; `void this.#retryOwed(gen)` | `#retryingOwed` flag ✓ |
| bot.ts:3919 | DEX HTTP poller | `() => void tick(gen)` | D-33 guard ✓ |
| bot.ts:4667 | Dry-run outcomes | `runDryRunOutcomes` (named ref) | Skips while running ✓ |
| exitEngine.ts:6528, 6635 | Exit poll | `pollTick` | D-33 guard ✓ |
| detector.ts:2191 | Anti-rug HTTP poller | async arrow | D-33 guard ✓ |
| auth.ts:21 | Session cleanup (1 h) | sync | n/a |

So the AC-36 ban test must also detect the **indirect** form `() => void asyncFn()` (sync arrow that floats an async call), and a named-function reference (`setInterval(runDryRunOutcomes, ...)`), not only `setInterval(async () => ...)`. Otherwise the provider health loop passes the ban without a guard.

### 7. Test/scripts reference surface (moves must update all in the same commit)

- 556 `vi.mock`/`vi.doMock` calls naming a `src/` path (exact SPEC match).
- 131 test/script files import `src/` statically, 209 import it dynamically (`import('…src/…')`), 308 mention a `src/` path in any form. (The SPEC's 149 undercounts the dynamic imports.)
- About 1,947 non-import string literals in `test/`+`scripts/` name a `src/**.ts` path (child-process paths, `?realpath-second-copy` template imports, gate allow-lists).
- 207 tracked files outside `.planning/` mention `src/main.ts`/`src/bot.ts` (SPEC: 203). STATE.md has 12 such lines.
- **Gate scripts that hard-code `src/` paths** (must change in the move commit of that module): `scripts/check-signing-census.ts:311` `const LOCK_MODULE_REL = 'src/utils/nonceAuthority.ts';` [VERIFIED: read this session]; `scripts/check-realpath-mocks.ts:163-166` `['logger', './src/utils/logger.ts']`, `['notifier', './src/utils/notifier.ts']`, `['broadcaster', './src/api/ws/broadcaster.ts']` [VERIFIED: read this session]; `test/rails/probes/importProbe.ts:62` `new Set<string>(['src/main.ts', 'src/bot.ts'])`; `scripts/red-proof-conversions.ts` and `scripts/red-proof-bot-wiring.ts` (several `src/` literals); `test/realpath/harness/setup.ts` `vi.mock('../../../src/utils/logger.ts', ...)` and the notifier/broadcaster mocks.

## Placement Proposal (input to the D-10 checkpoint)

This is a judgment proposal derived from the live import graph (dependency-cruiser JSON, 131 modules / 453 dependencies) [VERIFIED: depcruise 18.9.1 run this session]. The operator approves it at D-10. **MOVE** means relocation only. **SPLIT** means verbatim extraction. **REFACTOR** means a behavior-neutral change that is neither (its own commit, judged by tests). **DEL** means deletion with a reason.

| Current | Proposed | Kind | Why here (importers → lowest common domain) |
|---------|----------|------|---------------------------------------------|
| utils/logger.ts | infra/logger.ts | MOVE (+init, Wave 3) | 37 importers across all domains |
| utils/notifier.ts | infra/notifier.ts | MOVE | infra; imports broadcast (infra after move) and redact |
| api/ws/broadcaster.ts | infra/broadcast.ts | MOVE | §3.1; removes notifier/anti-rug → api edges |
| utils/provider.ts | infra/providers/{provider,wsOwner…}.ts | REFACTOR (`ChainWsOwner`) + SPLIT | 741; class blocker |
| utils/abis.ts, withTimeout.ts, boundedRequest.ts, amounts.ts, redact.ts, repoRoot.ts, logRange.ts, telegramMarkdown.ts, processLock.ts | infra/*.ts | MOVE | Leaf helpers; `amounts` is used by db (infra), so it must be infra |
| guards/singleton.ts, guards/epoch.ts | infra/singleton.ts, infra/epoch.ts | MOVE | Used by infra/concurrency, chain, exit, anti-rug |
| utils/nonceAuthority.ts | infra/concurrency/nonceAuthority.ts | MOVE then SPLIT (636) | Keep the file name and the state core + `registerSingleton` in it (D-NONCE-AUTHORITY-ALL); pure helpers move out |
| utils/exitManager.ts | infra/concurrency/exitManager.ts | MOVE | 206 lines; keeps singleton name `exitManager` (identity test) |
| utils/db.ts | infra/db/{index,connection,…per-table}.ts | SPLIT (1051) | 74 statements grouped by table |
| utils/dbPath.ts, dbSchema.ts, dbUpgrade.ts | infra/db/*.ts | MOVE (+ `migrateSchemaSteps` break-up, non-money) | |
| NEW | infra/timers.ts (disposables registry) | NEW | AC-40; lowest layer every timer user can import |
| utils/envNumber.ts | config/{specs*,parse,rules}.ts | MOVE then SPLIT (932) | Becomes the zod schema's data source (D-05) |
| config.ts | config/{legacyEnvList→schema parts}.ts | MOVE then REFACTOR (schema) | `REQUIRED_ENV_VARS` 424 replaced; `CONFIG` removed (AC-28) |
| env/loadEnv.ts | config/loadEnv.ts | MOVE | |
| env/load.ts, env/loadLegacyLogOrder.ts | — | DEL (Wave 3) | Import-time loaders are banned (AC-22) |
| chainRegistry.ts | chain/{types,templates,allowlists,registry,context}.ts | SPLIT (692) | §3.1 |
| chainStop.ts | chain/chainStop.ts | MOVE | Importers api, bot, telegramListener (detection): detection may import only infra/config/chain/execution |
| utils/nativeCurrency.ts, positionRef.ts, positionDex.ts | chain/*.ts | MOVE | Importers span exit, anti-rug, api, execution; `positionDex` reads db (chain → infra ✓) |
| utils/honeypot/* | safety/honeypot/* | MOVE (+ bytecodeScan SPLIT, 413) | |
| utils/safetyProviders/* (incl. lockShare) | safety/providers/* | MOVE | |
| utils/tokenSafety.ts | safety/tokenSafety.ts | MOVE | |
| bot.ts liquidity (`waitForLiquidity`, `v3LiquidityGate`, …) | safety/liquidity.ts | SPLIT | §3.2 |
| riskManager.ts | risk/riskManager.ts | MOVE | 393; watch the limit when adding `init()` |
| preflight.ts `checkWalletBalance`, `checkEntryExitAffordability` | risk/walletFloor.ts, risk/affordability.ts | SPLIT | §3.2; the app mid-run check and execution need them |
| utils/txManager.ts, txSettle.ts, privateApproval.ts, receiptDecoder.ts, walletNonceScan.ts, exitAbort.ts, minOut.ts | submission/*.ts | MOVE (+ txSettle SPLIT) | Used by both exit and execution; `minOut` is AC-3's shared helper |
| utils/mevStrategies/* | submission/mev/* | MOVE + SPLIT (reconciliation 1152 → incl. `gasMath`) | §3.2 |
| utils/exitBudget.ts | exit/exitBudget.ts | MOVE | Importers exit, api |
| exitEngine.ts | exit/{config,strategyMath,pricing,publicFallback,fullSell,worker,partialSell,monitor,attempts,…}.ts | SPLIT | The module keeping `registerSingleton('exitEngine', …)` is the one `identity.test.ts` must point at |
| anti-rug/* | anti-rug/* | stays; detector SPLIT (2244) | `exitTrigger`, `dryRunOutcomes` keep their places |
| api/* (incl. emergencyJob, helpers/positions) | api/* | stays (health.ts MOD) | |
| alphaDrop.ts, telegramListener.ts, newTokenAlert.ts | detection/*.ts | MOVE | |
| bot.ts DEX listeners (`watchFactoryEvents`, `dexWsSubscriber`, `createHttpPoller`) | detection/*.ts | SPLIT | |
| bot.ts buy pipelines (`submitBuyTx`, `deliberateBuyBody`/`confirmDeliberateBuy`/`runDeliberateBuy`, `snipeNewPair`, `snipeNewV3Pool`, `decideIntent`/`recordLandedIntent`/`armUnderIntent`, `settleSnipeAfterError`) | execution/*.ts | SPLIT | |
| preflight.ts remainder | ops/preflight/{checks…,runner,index}.ts | SPLIT | |
| main.ts | app/main.ts | MOVE + REFACTOR | AC-19 |
| bot.ts orchestration (`startMultiChainBot`, `bootFromResume`, `resume*`, `rebaselineAtRestart`, `runShutdownCleanup`, periodic checks) | app/{orchestrator,resume,periodicChecks,shutdown,…}.ts | SPLIT | |
| twoStageShutdown.ts, utils/exitWatchdog.ts, guards/nodeFloor.ts | app/*.ts | MOVE | Importers bot/main only |
| guards/directEntry.ts | — | DEL | Exists only to refuse `node src/bot.ts` (Open Q8) |

### Matrix differences from ARCHITECTURE.md §4.1 (each needs an operator ruling at D-10)

| # | Difference | Evidence | Reason |
|---|-----------|----------|--------|
| M1 | **infra → config allowed (runtime). config imports nothing in `src/`.** §4.1 had config → logger and infra → nothing | `provider.ts` imports `CONFIG`; `notifier`, `boundedRequest`, `nonceAuthority`, `txSettle`, `logRange`, `redact`, `exitBudget` read env through `envNumber` | AC-26 makes config the only env reader, so infra needs config values. config → infra/logger would then be a cycle (`logger` needs `LOG_LEVEL`). Config refusals therefore cannot log through the logger (see Pitfall 9 about env recordings capturing `logger.fatal`) |
| M2 | anti-rug → exit beyond `exitTrigger → fullSell` | `anti-rug/dryRunOutcomes.ts:26` `import { liveExitState, probePricePerToken } from '../exitEngine.ts'` | Dry-run outcomes price positions. Either allow `dryRunOutcomes → exit` (a named leaf such as `exit/liveState.ts` + `exit/pricing.ts`) or route it through the barrel |
| M3 | chain holds runtime state (`chainStop` with DB rows, `positionDex` reading DB) | importer analysis above | detection and api both need chain-stop; neither may import app/risk |
| M4 | Helper fence pattern (D-03) | — | New rule, e.g. "`<name>.steps.ts` importable only by `<name>.ts`" |
| M5 | R-SIGN redefined | Census: tx-signing sites today in `bot.ts` (1), `exitEngine.ts` (6), `mev/flashbots` (3, plus 1 message-signing), `mev/bloxroute` (1), `mev/passthrough` (1), `privateApproval` (1), `txManager` (1), `txSettle` (1); 15 locked + 2 unlocked in `scripts/recover-sell-ladys.ts` [VERIFIED: `node scripts/check-signing-census.ts --print` run this session] | §4.1's "only 5 modules import txManager" is too narrow for the Phase 24 modules. The approved signer set = the post-move modules holding those sites (Open Q5) |
| M6 | R-ENV tightened to `config/` only | AC-26 | §4.1 also allowed `chain/registry.ts` |
| M7 | R-PRIVATE-SNIPE expressed as direct-import + reachability to the **public buy leg** only | snipe → arm → exit → publicFallback is a legitimate static path (Open Q4) | A literal "cannot reach public submission" fails on today's graph |
| M8 | `app/main.ts` importable by nobody; `scripts/` never `app/main.ts` | §4.1 | unchanged |

## Money-Path List Draft (input to the AC-15 checkpoint)

Classification by the AC-15 definition (signs, submits, settles, decides a buy/sell/approval, or runs inside `withNonceLock`/the sell lock). **The lock column is [ASSUMED] from function names and call structure; verify each by reading the function at plan time.**

| Function | Money-path? | Lock its helpers need (D-03) |
|----------|-------------|------------------------------|
| fullSellLocked, executePartialSell, executePublicFallbackSell, executePublicFallbackSellV3 | yes | sell-lock token; nonce token for helpers inside `withNonceLock` |
| decideExitAttempt, recordAttemptFromChain | yes | sell-lock token (inside the sell run) |
| settleUnderLock, submitWithReconciliation, Flashbots/Passthrough/Bloxroute `sendTransaction` (+ `signAndSubmit`, `signAndSettle`), `settleOpenNonce` | yes | nonce token |
| deliberateBuyBody, snipeNewPair, snipeNewV3Pool | yes | fence; nonce token for helpers inside the buy's `withNonceLock` |
| decideIntent (boot buy-intent resolution), pollExitStrategy (sell decision) | yes | fence only |
| dispatchAntiRugExit, scheduleConfirmBlocksGate | gray (decides an anti-rug sell) | fence; operator rules |
| controlRoutes (force/emergency sell routes) | gray (operator-commanded sell) | fence; operator rules |
| delegatesOnlyToImplementationSlot (honeypot gate) | gray (gates a buy; pure analysis) | operator rules |
| bootFromResume | non-money, but pinned by boot-order tests (AC-47) | — |
| migrateSchemaSteps, buildChainRegistry, chainRoutes, tradeRoutes, createHttpPoller | non-money | — |

AC-16 coverage: `@vitest/coverage-v8` 5.1.2 is installed. `npm run test:coverage` covers unit+integration only, so AC-16's real-path measurement needs `vitest run --project realpath --coverage --coverage.include=<file>` and a small reader that filters `coverage-final.json` (istanbul `branchMap`) to the function's line span. Run it once per function and put the output in the SUMMARY.

## Standard Stack

### Core (all already installed; versions verified this session)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| dependency-cruiser | 18.9.1 (devDep, exact) | Architecture gate (matrix, cycles, signer, reachability, fence) | Already the cycle gate (`check:cycles`); supports `dependencyTypesNot`, `reachable`, `$1` group matching [CITED: github.com/sverweij/dependency-cruiser v18.9.0 rules-reference.md] |
| zod | 4.6.7 (add to `dependencies`, exact) | Typed env schema (D-05/D-07) | Operator decision. Hoisted at `node_modules/zod` already (lockfile marks it `"dev": true`, so it flips on install) [VERIFIED: npm registry + package-lock.json + gsd legitimacy check OK] |
| typescript (TS 6 alias `npm:@typescript/typescript6@6.0.2`) | 6.0.2 | Compiler API for the size counter, pure-move/split checks, D-12 bans | Census and gates already load it; TS 7 has no stable JS API for tools (Phase 26 TOOL-F1) |
| typescript7 (`npm:typescript@7.0.2`) | 7.0.2 | Blocking typecheck that enforces the D-03 tokens | Already in `npm run typecheck` |
| vitest | 5.1.2 | Tests, shared init setup (D-09) | Existing |
| @vitest/coverage-v8 | 5.1.2 | One-time AC-16 branch coverage | Existing |
| pino | 10.4.0 | Logger (init change only) | Existing |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| prettier | 3.10.2 | `format:check` after every move (specifier length changes reflow lines) | Run on changed files in each move commit (NAC-4) |
| eslint | 10.17.0 | One-time cross-check of the size counter (SUMMARY only) | Not the gate (blank template line difference) |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Custom AST size counter | ESLint `max-lines`/`max-lines-per-function` (`skipComments`, `skipBlankLines`, `IIFEs: true`) | ESLint drops blank lines inside templates (511 vs SPEC 512) and skips IIFEs unless `IIFEs: true`. It cannot implement AC-11's "lines inside a multi-line string or template" count. Use it only as a one-time cross-check |
| In-repo move codemod (TS AST) | WebStorm "Move file" refactor / ts-morph `moveToDirectory` | Neither updates `vi.mock` strings, child-process path strings, `?query` template imports or gate-script literals; ts-morph is not installed (no new deps) |
| `eslint-plugin-boundaries` | — | §4.2: optional editor feedback only; dependency-cruiser is the gate |

**Installation:** `npm install --save-exact zod@4.6.7` (moves it to `dependencies`; verify `package.json` shows `"zod": "4.6.7"` with no caret).

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| zod | npm | 4.6.7 published 2026-10-12 | ~492M/wk | github.com/colinhacks/zod | [OK] (gsd package-legitimacy; no postinstall, not deprecated) | Approved (D-07, operator-approved exact version) |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none
No other new packages. All tools above are already installed.

## Architecture Patterns

### System Architecture Diagram (target boot/data flow)

```
node src/app/main.ts
   │  (static imports: app/nodeFloor, infra/processLock, config — all inert)
   ▼
[config.init({holdBack:['LOG_LEVEL']})] ── loads .env once (shell > .env > default) ── refusals → stderr + exit 1
   ▼
[parse argv] ──bad──► refuse MAIN_BAD_ARGS
   ▼
[acquireProcessLock] ──held──► refuse PROCESS_LOCK_HELD          (NAC-6: nothing stateful before here)
   ▼
dynamic import('./orchestrator.ts')  (or static; imports are inert either way)
   ▼
[initLogger → initDb(path) → init risk/exit config → api init(pkg.json, session timer)]  each init: second call throws
   ▼
startMultiChainBot: preflight → per-chain contexts → MEV health → intervals via timer registry
   → resume exit monitors → resume anti-rug (AUD-BUY-038 order) → DEX listeners → API → Telegram
   ▼
runtime: detection ─► execution ─► submission(withNonceLock token) ─► chain
         exit monitor ─► sell lock token ─► submission ;  anti-rug ─► exit/fullSell (narrow edge)
   ▼
SIGINT/SIGTERM → drain in-flight buys/sells → registry.disposeAll() → closeDb() → exit
                 (grace force-exit timer: see Open Q6)
```

### Recommended Project Structure
```
src/
├── app/          # main.ts (only starter), orchestrator, resume, periodicChecks, shutdown, watchdog, nodeFloor
├── config/       # loadEnv, schema/*.ts (zod, split by area), accessors, error builders
├── infra/        # logger, notifier, broadcast, timers (registry), providers/, db/, concurrency/, helpers
├── chain/        # types, templates, allowlists, registry, context, chainStop, positionRef/positionDex, nativeCurrency
├── safety/       # honeypot/, providers/, tokenSafety, liquidity
├── risk/         # riskManager, affordability, walletFloor
├── submission/   # txManager, txSettle(+steps), privateApproval, receiptDecoder, minOut, walletNonceScan, exitAbort, mev/
├── exit/         # config, pricing, publicFallback, fullSell(+steps), partialSell, worker, monitor, attempts, exitBudget, index
├── anti-rug/     # registry, listener, wsLifecycle, backfill, dispatch, signals/, evaluate, exitTrigger, dryRunOutcomes, …
├── execution/    # submitBuy, deliberateBuy(+steps), snipeV2, snipeV3, intents, arm
├── detection/    # dexListener, httpPolling, telegramListener, alphaDrop, newTokenAlert
├── ops/          # preflight/{checks/*, runner, index}
└── api/          # unchanged internal layout
```

### Pattern 1: Move codemod + pure-move check (AC-5, AC-7)
**What:** One in-repo script performs a move (`git mv` + rewrite every reference). A second, independent check judges a commit as a pure move.
**Rewrite scope (from the reference surface above):** every string literal in `src/`, `test/`, `scripts/` (and root `*.ts`/`*.cjs` configs) that resolves to the moved file. That covers: import/export-from specifiers, `import()` (string and no-substitution template, **including `?query` suffixes** like `?realpath-second-copy`), `vi.mock`/`vi.doMock`/`vi.unmock`/`vi.importActual` specifiers, `require`/`createRequire().resolve`, repo-root-relative literals (`'src/utils/db.ts'`, `'./src/utils/logger.ts'`), and `path.join(..., 'src', 'x.ts')` segment forms. Resolve relative literals from the containing file and root-relative ones from the repo root.
**Check:** for each commit typed as a move, pair deleted and added files by **normalized content**, not by git's `-M` similarity, because small files fall under 50% after specifier rewrites. Normalized content means TS token stream with every string literal that resolves to a moved file replaced by its canonical target, whitespace and newlines ignored (prettier reflows long import lines). Pairs must be token-identical, including comments. Modified, not-renamed files may differ only in such literals. Test files: same rule (NAC-1).
**Classification:** the commit subject type. Recommended: `move(27-NN): …` and `split(27-NN): …`. `check:commits` only judges `behavior:` and recordings, so these types do not interact with it [VERIFIED: check-commit-taxonomy.ts header]. Run the check with `--rev <sha>` (per commit) and `--range <base>..HEAD` (wave gate / verifier).

### Pattern 2: Split check with counts + comment multiset + D-04 await count (AC-6, AC-8, D-04)
- Statement hash = hash of the normalized token text of each **top-level** statement, **excluding** import declarations, `export … from`, and bare `export { … }` lists, with the `export`/`export default` modifiers stripped (a helper that becomes exported when it moves is still the same statement). Compare multisets with counts across all files the commit changes.
- Comment multiset = every comment (leading/trailing trivia, JSDoc included), trimmed, across the changed files, with counts. **Consequence: a split commit adds no new comment, not even a header on a new file.** New-file headers go in a later docs/refactor commit.
- AC-8: an emptied file must be deleted in the same commit (the check fails if a changed file has zero non-import statements left).
- **What a split cannot do:** when a moved function assigns a module-level `let` that stays behind, it fails to compile (ES live bindings are read-only to importers). Move state together with all its writers (Pattern 2 of ARCHITECTURE.md). If a new accessor is needed, add it in a **preceding REFACTOR commit inside the original file**, so the split stays verbatim.
- D-04 mode (`--break-up <file>#<fn>`): count `AwaitExpression` nodes (plus `for await`) in the original function vs the caller plus its new fenced helpers. Pass when `after − before == awaited helper calls added`. Print both counts for the SUMMARY.

### Pattern 3: Break-up of a money-path function (closures sharing mutable state)
Recommended shape: a per-call **state object** (one `interface FullSellRun { … }` built at the top of the original function, holding what the closures shared) passed to each helper together with the lock token. Prefer it over long parameter/return lists. It keeps the order of effects visible, makes the D-04 count trivial, and lets the census follow `run`-carrying calls (each helper call must be `await`ed or `return`ed, or the census marks the site `unknown`) [VERIFIED: census lock-status rules, check-signing-census.ts:120-150].

### Pattern 4: Size gate (AC-11–AC-14)
Count a line when any non-comment token (JSDoc excluded) covers it, including every line of a multi-line string/template. Function span = `getStart()` (after leading trivia) to `getEnd()`, nested functions included. Function forms: every `ts.isFunctionLike` node with a body (declarations, methods, constructors, get/set accessors, arrows, function expressions, IIFEs included). One `scripts/check-sizes.ts` with `--files` (400) and `--functions` (120) modes, a refusal on zero files scanned, and no allow-list. The prototype reproduced all 16 files and 29 functions of the SPEC exactly (Code Examples).

### Pattern 5: init() seam (D-08) — three shapes
**5a. Module state + guard:**
```typescript
// infra/db/connection.ts (sketch)
let conn: Database.Database | null = null;
export class NotInitializedError extends Error { constructor(m: string) { super(`${m} used before init()`); this.name = 'NotInitializedError'; } }
export class AlreadyInitializedError extends Error { constructor(m: string) { super(`${m}.init() called twice`); this.name = 'AlreadyInitializedError'; } }
export function initDb(opts: { path: string; vitest: boolean }): void {
    if (conn !== null) throw new AlreadyInitializedError('db');
    conn = openGuardedDb(opts.path, { vitest: opts.vitest, current: CURRENT_SCHEMA_VERSION, legacyCwd: process.cwd() });
    // pragmas in today's order, then the Vitest fresh-DB exception, then prepareStatements(conn)
}
export function requireDb(): Database.Database { if (conn === null) throw new NotInitializedError('db'); return conn; }
```
**5b. Keep call sites unchanged for exported statements and consts.** `db.ts` exports 74 prepared statements/transactions used as `getPauseState.get()`, `setPauseState.run(...)`. Export a delegate with the same method surface whose methods go through the guard to the statement prepared in `initDb()`. For an exported const such as `exitConfig` (read as `exitConfig.x` in `api/helpers/positions.ts`), use either a frozen getter-object delegate or a one-time call-site change to `getExitConfig()`, which needs a ruling under D-08's "call sites unchanged" (Open Q2). The raw `db` export (`world.ts` uses `dbModule.db`; `api/routes/controls.ts` imports `db`) becomes `requireDb()`.
**5c. Logger (deferred root).** pino children follow later level changes on the parent (probed: child of a level-`info` root reports `isLevelEnabled('debug') === true` after `root.level = 'debug'`). And `pino(opts, stream)` with a plain stream object registers no exit listener (probed: +0). So: create the root at import with a forwarding stream object whose target is unset, and keep every `logger.child()` call at import. `initLogger({ level })` then sets `root.level` and installs `pino.destination(1)` as the target, which brings back today's exit-flush. A write before `initLogger` throws the named error (AC-23). Probe again in the plan before committing to this shape.

**Init order (recommended):** `app/main.ts`: `config.init({ holdBack: ['LOG_LEVEL'] })` (refusals on stderr) → args → process lock → `initLogger` → `initDb` → risk/exit config inits → api init → start. Scripts: the same sequence minus the lock, with `holdBack` per today's loader choice (`env/load.ts` users honor `.env`'s `LOG_LEVEL`: `audit-honeypot-checker`, `preflight`, `recover-sell-ladys`, `telegram-login`; `loadLegacyLogOrder` users hold it back: `capture-launch`, `db-init`, `db-upgrade`, `pause`, `resume`, and `src/main.ts`) [VERIFIED: grep of the two loader imports]. `npm run preflight` must init with the probe-copy path and never `initDb` on the live file (AC-25).

### Pattern 6: Config module on zod 4.6.7 (D-05–D-07)
- Blank handling: `z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v), <field>)`. Never bare `z.coerce.number()`: `z.coerce.number().safeParse('')` returns `0` [VERIFIED: probed with installed zod 4.6.7].
- Per-field `error` functions built from shared message builders reproduce `EnvNumberError`/`EnvRuleError` text (D-06). A schema-level `error` beats per-parse maps [CITED: zod v4.6.7 error-customization.mdx]. Issues omit `input` by default (probed: `'input' in issue === false`), which supports NAC-8.
- Accessor style: keep today's per-call reads. `readEnvNumber(key, env = process.env)` already parses on every call, so the config module exposes the same functions (`number(key)`, `chainNumber(prefix, key)`, `optionalNumber`, `string`, `flag`, `isVitest()`) with `process.env` defaults living only in `src/config/`. Boot-time reads (`riskConfig`, `exitConfig`, legacy `CONFIG`) move into `init()`s and are read once there (AC-30).
- The schema is split across files (Statement blocker 3) and merged in `config/schema.ts`. `.env.example` sync tests read the merged schema.

### Pattern 7: dependency-cruiser rules (AC-44, AC-45)
```javascript
// .dependency-cruiser.cjs excerpts (sketch; matrix per the D-10 ruling)
{ name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
// types-only crossing: forbid the runtime edge, allow type-only
{ name: 'infra-runtime-leaf', severity: 'error', from: { path: '^src/infra/' },
  to: { path: '^src/(?!infra/|config/)', dependencyTypesNot: ['type-only'] } },
{ name: 'api-only-from-app', severity: 'error', from: { path: '^src/(?!app/|api/)' }, to: { path: '^src/api/' } },
{ name: 'nobody-imports-main', severity: 'error', from: {}, to: { path: '^src/app/main\\.ts$' } },
// D-03 fence: <x>.steps.ts importable only by <x>.ts (group matching)
{ name: 'steps-fence', severity: 'error', from: { path: '^(src/.+?)(\\.steps)?\\.ts$' },
  to: { path: '\\.steps\\.ts$', pathNot: '^$1\\.steps\\.ts$' } },
// R-PRIVATE-SNIPE (transitive): reachable rule
{ name: 'snipe-no-public-buy-leg', severity: 'error', from: { path: '^src/execution/snipe' },
  to: { path: '^src/execution/deliberatePublicLeg\\.ts$', reachable: true } },
```
`tsPreCompilationDeps: true` is already set, so type-only edges are classified, and dynamic `import()` is an ordinary edge [CITED: rules-reference.md "dependencyTypes and dependencyTypesNot", "reachable", "group matching"]. **depcruise exits 0 with "0 modules, 0 dependencies cruised"** [VERIFIED: probed with `--include-only '^nothing/'`], so the CI step needs a wrapper (`scripts/check-deps.ts`) that runs `--output-type json` and fails on `summary.totalCruised === 0` (or below a floor) and on any violation. `check:cycles` today covers `src scripts` but is **not a CI step** [VERIFIED: test.yml read this session]. AC-45 fixtures: put violating modules in a fixture folder cruised with `--config` + an `--include-only` override, record the `err` output in the SUMMARY, and do not add them to the permanent suite (test-run economy).

### Pattern 8: D-03 lock tokens
```typescript
// infra/concurrency/nonceAuthority.ts (sketch; same module, identity kept)
declare const nonceHeldBrand: unique symbol;
export interface NonceLockHeld { readonly [nonceHeldBrand]: true; readonly key: string }
export async function withNonceLock<T>(chain: string, walletAddress: string,
    op: (held: NonceLockHeld) => Promise<T>, opts: NonceLockOptions = {}): Promise<T> { /* … op(heldToken) … */ }
```
Today's signature is `export async function withNonceLock<T>(chain: string, walletAddress: string, op: () => Promise<T>, opts: NonceLockOptions = {}): Promise<T> {` [VERIFIED: nonceAuthority.ts:913]. Zero-argument callbacks still type-check. The sell lock today is `export function tryAcquireSellLock(chainName: string, tokenAddress: string, opts: { ticket?: NonceLockTicket; holder?: string } = {}): boolean {` [VERIFIED: exitManager.ts:69]. Its two callers use `if (!tryAcquireSellLock(...))` (exitEngine.ts:3237, 5605), so a `SellLockHeld | null` return keeps both call sites type-correct. The hand-off must give the token to the new holder: `export type SellLockRelease = 'released' | 'handed-off' | 'upgrade-cancelled';` [VERIFIED: exitManager.ts:45]. A `as NonceLockHeld` cast can forge a token. Review checks for it, and Phase 28's `strictTypeChecked` (`no-unsafe-type-assertion`-style rules) can make it mechanical later.

### Pattern 9: In-flight guard + disposables registry (AC-33–AC-42)
```typescript
// app/periodicChecks.ts (sketch) — D-33 skip rule
let inFlight = false;
timers.every('mev.health', 5 * 60_000, async () => {
    if (inFlight) { log.debug({ op: 'mev.health.tick-skipped' }, 'MEV health tick skipped: previous tick still running'); return; }
    inFlight = true;
    try { /* each await bounded: withTimeout(..., RPC_TIMEOUT_MS) / notifier timeout (NAC-9) */ }
    finally { inFlight = false; }
});
```
Registry rules: look up `globalThis.setTimeout`/`setInterval`/`setImmediate` **at each call** (never capture them at import), so Vitest fake timers installed after module load still intercept (the realpath harness runs on fake timers and pins ethers' 10 ms batching timer). Keep `.unref()` semantics per handle. `disposeAll()` clears everything and marks the registry closed, and a later request is logged and not started (AC-42). Expose `liveCount()` for AC-41.

### Anti-Patterns to Avoid
- **Shims at old paths** (D-ROLLBACK): `vi.mock` would hit the shim while callers import the new module.
- **Fixing while moving** (NAC-2): a capital bug found in a move stops the line.
- **Capturing `setTimeout` at import in the registry**: breaks fake timers and changes recordings.
- **A lazy Vitest-only init**: rejected (D-09/D-ROLLBACK).
- **Header comments added in split commits**: fails the comment multiset.
- **New `shared/`/`common/` folder**: every file gets a real domain (§2.3).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Import-graph rules, cycles, reachability | Custom graph walker | dependency-cruiser 18.9.1 | Classifies type-only/dynamic edges, `reachable`, group matching |
| Env parsing/validation | More hand parsers | zod 4.6.7 (D-05) | Operator decision. Keep the spec data and messages |
| TS parsing in gates | Regex scans | TS 6 compiler API (as census/`check:vi-mock` do) | Comments/strings are ignored correctly |
| Specifier resolution in the codemod/check | Own resolver | `ts.resolveModuleName` + `createRequire` (reuse `check-vi-mock-paths.ts`'s exported `resolveSpecifier`/`loadResolverOptions`) | Same resolution the mock gate trusts |
| Signing-site lock proof | New analysis | Existing census (`check:census`) | Transitive, type-aware; update `LOCK_MODULE_REL` only |
| Child-process import observation | New harness | `test/rails/spawnRailedChild.ts` + `importProbe.ts` / `loadedModulesProbe.ts` patterns | Rails already scrub env and watch listen/connect/DB opens |

(The size counter, the pure-move/split checks and the codemod *are* hand-built. AC-11's counting rule and the repo's reference forms are not covered by any existing tool; see Alternatives.)

## Runtime State Inventory

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | None keyed by source path. `data/bot.db` is located via `findRepoRoot(import.meta.filename)` (an upward search, depth-independent). `registerSingleton` names are string constants (`'exitEngine'`, `'nonceAuthority'`, …), not paths. Recordings contain no `src/` paths [VERIFIED: grep of test/realpath/recordings] | None. Keep singleton names exactly |
| Live service config | None in git-external services | None |
| OS-registered state | Process lock dir is fixed per platform from constants (`defaultLockDir`) [VERIFIED: processLock.ts:28-36]. **Unknown:** any operator shortcut, `.bat`, Task Scheduler entry or terminal history running `node src/main.ts` | Ask the operator at the entry-point plan; AC-20 docs/runbook changes cover the documented paths |
| Secrets/env vars | `.env` key names unchanged. `ALCHEMY_URL` becomes an alias of `ETH_RPC_URL` (AC-28, OD-63 behavior commit) | No key rename. Preflight WARN names both keys, never values (NAC-8) |
| Build artifacts | `dist/` (git-ignored) holds a stale old CommonJS-era build (`bot.js`, `exitEngine.js`, `env/`, …); `coverage/`, `graphify-out/`; `.planning/intel`, `.planning/codebase`, the graphify graph (406 commits stale) all name old paths | Confirm nothing runs `dist/`; refresh intel/codebase maps after the phase |

## Common Pitfalls

### Pitfall 1: Single statements bigger than a split can move
**What goes wrong:** The 400-line gate cannot pass after the move/split waves even with all six >400 functions broken up. `ChainWsOwner` (583) and `REQUIRED_ENV_VARS` (424) are single statements.
**How to avoid:** Schedule a `ChainWsOwner` decomposition (REFACTOR, WS path, own tests) and the multi-file schema before the 400-line gate turns blocking. Add both to the "Order forced by the measurements" list.

### Pitfall 2: D-09's shared setup meets `vi.resetModules()`
**What goes wrong:** 37 test/helper files call `vi.resetModules()` and re-import (`world.ts` `loadGraph`, `envMatrix.test.ts`, `buyNonceLock.test.ts`, `riskManager.test.ts`, `identity.test.ts` through `world.ts`, …). Each re-import is an uninitialized module, so D-08's guard throws.
**How to avoid:** Helpers (`world.ts` `loadGraph`) call the init sequence after their re-imports. Test files that reset and re-import need an explicit init line, which **contradicts "no test file is edited"** (Open Q7). AC-47's invariant tests (`identity.test.ts`, `boot.test.ts`) reach the graph through `world.ts`, so only the helper changes for them.
**Warning signs:** `NotInitializedError` in any test after the seam lands.

### Pitfall 3: Prettier reflow after specifier changes
A longer path pushes an import past `printWidth: 160` and prettier re-wraps it, so a line-based "only specifiers changed" check fails. **Avoid:** token-stream comparison (Pattern 1) and `format:check` on changed files.

### Pitfall 4: git rename detection
Small files fall under git's 50% similarity after rewrites and show as D+A. **Avoid:** pair by normalized content in the check. Never rely on `-M`.

### Pitfall 5: Gate scripts and helpers that hard-code `src/` paths
Census `LOCK_MODULE_REL`, realpath-mocks `ALLOWED_MODULES`, `importProbe` entries, red-proof scripts, `realpath/harness/setup.ts` mocks. **Avoid:** the codemod rewrites them in the same commit as the move. Re-run `check:census`, `check:realpath-mocks` and `check:smoke` when those modules move.

### Pitfall 6: `import.meta` meaning changes with the file's location
`health.ts:23` `join(import.meta.dirname, '../../../package.json')` breaks if `api/routes/health.ts` changes depth (it doesn't under this proposal; AC-22 replaces it anyway). `registerSingleton(…, import.meta.filename, …)` identity follows the module that keeps the call. `provider.ts` `createRequire(import.meta.filename)` still resolves `node_modules` upward. `directEntry`'s `'..', 'bot.ts'` path dies with `bot.ts`.

### Pitfall 7: `?realpath-second-copy` template imports escape every static gate
`identity.test.ts` loads `` import(`../../../src/exitEngine.ts?realpath-second-copy`) ``. Neither `typecheck` nor `check:vi-mock` resolves it. **Avoid:** the codemod handles `?query` forms. The module keeping `registerSingleton('exitEngine', …)` must be the one these specifiers name.

### Pitfall 8: The logger breaks AC-21
pino's default destination adds an `'exit'` listener at import. **Avoid:** Pattern 5c, and add the logger to the init list (Open Q1).

### Pitfall 9: The env-recording generator depends on import-time parsing
`envMatrix.test.ts` resets modules, imports the modules exporting `CONFIG`, `buildChainRegistry` and `canSnipe`, and records `ok`/`exit`/`threw` with the `logger.fatal` lines. Its key list is the AST inventory of `process.env.X` accesses in those modules. After the seam: no parsing on import, no `process.env.X` in those modules, `CONFIG` gone. **Avoid:** (1) a test-harness commit that drives `init()` and takes the key list from the schema, with recordings unchanged (the refusal path must keep `logger.fatal` + `process.exit(1)` semantics, or the `kind: 'exit'` records change); (2) only then the OD-63 `behavior:` commits (removing `CONFIG` changes `_baseline.json`). Note M1: if config cannot import the logger, the init caller must emit the same fatal log.

### Pitfall 10: AC-41 cannot see unref'd timers
Probe: three timers (one unref'd) + one immediate → `getActiveResourcesInfo()` lists `['Timeout','Timeout','Immediate']`. The unref'd timer is invisible. **Avoid:** assert `registry.liveCount() === 0` as well, alongside the AC-41 check.

### Pitfall 11: The shutdown grace timer vs "every timer disposed before the DB closes"
`twoStageShutdown.ts:106` arms an unref'd force-exit timer **before** cleanup, so a hung cleanup (including `closeDb`) still exits. Disposing it before `closeDb` removes that backstop (Open Q6).

### Pitfall 12: Fake timers and the registry
The realpath harness installs fake timers after modules load. A registry that captured `setTimeout` at import would schedule real timers and change recordings. **Avoid:** resolve the global at call time (Pattern 9).

### Pitfall 13: Statement delegates and the DB capture
`world.ts` `installDbCapture(db, timeline)` wraps the connection that `db.ts` opened. Statements prepared in `initDb()` must be prepared on the captured connection, so `initDb` must run before capture installs (or capture must wrap `prepare` first). Check the DB-write order in recordings at the first wave gate after the seam.

### Pitfall 14: Census and break-ups
The census marks a site `unknown` when any call on the chain to it is not `await`ed or `return`ed inside the lock [VERIFIED: check-signing-census.ts:120-134]. A helper call that isn't awaited makes `check:census` fail (good), but plan for it. `enclosing` names change in break-ups; only unlocked/excluded/dead rows are keyed by them, and today's unlocked rows are all in `scripts/` [VERIFIED: signing-census-exceptions.json].

### Pitfall 15: `mainEntry.test.ts` encodes today's entry structure
Test (4) asserts the entry's first two statements are side-effect imports (Node floor, legacy-log-order loader) and that a real load brings in exactly `[entry, nodeFloor, envEntry, envLoader, lock]`. Test (5) parses `bot.ts`'s direct-entry guard. Test (6) covers `directEntry.ts` [VERIFIED: mainEntry.test.ts:225-300]. All three must be re-expressed for `app/main.ts` (NAC-6 carried), as a planned test change outside move commits.

### Pitfall 16: AC-36's ban must see indirect async callbacks
`provider.ts:866` passes `() => void this.#checkStale(...)`. A ban that only looks for `async` arrows misses it. Detect any interval callback whose body calls a function returning a Promise (type-aware via the checker), plus named function references.

## Code Examples

### Size counter core (prototype that reproduced the SPEC numbers)
```typescript
// Source: this session's prototype (TS 6 alias compiler API); reproduces SPEC 16 files / 29 functions exactly
const isJsDoc = (k: ts.SyntaxKind) => k >= ts.SyntaxKind.FirstJSDocNode && k <= ts.SyntaxKind.LastJSDocNode;
function codeLines(sf: ts.SourceFile): Set<number> {
    const lines = new Set<number>();
    const lineOf = (p: number) => sf.getLineAndCharacterOfPosition(p).line;
    (function visit(n: ts.Node) {
        if (isJsDoc(n.kind)) return;
        const kids = n.getChildren(sf);
        if (kids.length === 0) {
            if (n.kind === ts.SyntaxKind.EndOfFileToken) return;
            for (let l = lineOf(n.getStart(sf)); l <= lineOf(n.getEnd()); l++) lines.add(l); // multi-line templates count every line
        } else kids.forEach(visit);
    })(sf);
    return lines;
}
// function size: count lines in [lineOf(fn.getStart(sf)), lineOf(fn.getEnd())] that are in codeLines(sf),
// for every node where ts.isFunctionLike(n) && n.body !== undefined (nested functions count in their parent)
```

### D-09 shared init setup (realpath: harness-owned; unit/integration: this file)
```typescript
// test/rails/initSetup.ts — listed AFTER test/rails/setup.cjs (and after harness/setup.ts if ever used there)
import { beforeAll, vi } from 'vitest';
const OPT_OUT = new Set<string>([/* repo-relative test files that drive init() themselves */]);
beforeAll(async (_ctx, suite) => {                      // Vitest 5.1.2: (context, suite: Suite | File)
    const file = (suite as { filepath?: string }).filepath ?? '';
    if ([...OPT_OUT].some((p) => file.replaceAll('\\', '/').endsWith(p))) return;
    const mod = await import('../../src/infra/db/index.ts'); // dynamic: goes through this file's vi.mock registry
    if (!('initDb' in mod) || vi.isMockFunction(mod.initDb)) return; // factory mock without initDb, or automock
    mod.initDb({ path: freshTempDbPath(), vitest: true });
});
```
Notes: `'x' in mod` is safe on a factory mock (the proxy has only a `get` trap; `mod.x` on a missing export throws `[vitest] No "x" export is defined on the … mock`) [VERIFIED: node_modules/vitest/dist/chunks/index.C7Nn66Gy.js:450-470 read this session].

## D-09: The Four Confirmations

1. **`beforeAll` vs hoisted `vi.mock`: confirmed, with a condition.** Setup files run per test file *before* the test file is imported [CITED: vitest runtime/runner/collect.ts via Context7]. A `beforeAll` they register runs after collection, which is after the test file's hoisted `vi.mock` calls and its static imports. Mock registrations queue setup-first, test-last, and the last one wins [CITED: vitest bareModuleMocker.ts via Context7]. **Condition:** the setup must import `src/` **dynamically inside the hook**. A static import at the top of the setup file would load the real module before the test file's mocks are registered (and before `harness/setup.ts`'s logger mock in the realpath project).
2. **Mocked DB module: handled** with the `'initDb' in mod` / `vi.isMockFunction` check above. A factory mock that omits `initDb` is skipped. An automock's `initDb` is a mock function and is skipped. A partial mock (`importOriginal` spread) has the real `initDb` and is initialized.
3. **Opt-out mechanism:** an `OPT_OUT` set in the setup file, keyed by test file path, read from the hook's second argument (`suite.filepath` for the top-level File task; the type is `(context, suite: Readonly<Suite | File>)` in 5.1.2) [VERIFIED: node_modules/vitest/dist/chunks/config.d.BpJq6tRA.d.ts:3220-3222]. No marker goes into the test files, which keeps D-09's no-edit intent for opt-outs. Alternative: `expect.getState().testPath` [CITED: vitest docs test-context.md].
4. **Ordering:** `setupFiles` run in array order [CITED: vitest docs config/setupfiles.md]. Order: `test/rails/setup.cjs` (env scrub + inert `.env.test`) → (realpath only) `test/realpath/harness/setup.ts` (logger/notifier/broadcaster/axios/telegram mocks, harness state) → the new init setup. **For the realpath project, the harness's `loadGraph` must own init** (it calls `vi.resetModules()` per scenario), so the realpath project should not include the shared DB init. Its `world.ts` adds the init call after its dynamic imports. Under `isolate: true` (default), each test file has its own module registry, so a per-file `beforeAll` init is per file.
**Plus a falsified premise:** the 37 `resetModules` files (Pitfall 2) need an init after each reset (Open Q7).

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| ESLint `max-lines` as the size gate (ARCHITECTURE §4.2) | AST counter matching AC-11 | This phase | ESLint is a one-time cross-check only |
| `vi.mock` path strings | `vi.mock(import('…'))` (typed path) | Vitest docs | Not adopted here (no test rewrite until Phase 28); the codemod handles strings |
| `beforeAll((suite) => …)` (Vitest ≤4) | `beforeAll((context, suite) => …)` | Vitest 5 | Use the second argument [VERIFIED: 5.1.2 types] |

**Deprecated/outdated:** ARCHITECTURE.md §3's map lists `utils/retry.ts`, `blocklist.ts`, `gasManager.ts`, `pairDiscovery.ts`, `raceTelemetry.ts`, which are already deleted; its line ranges are stale (`bot.ts` was 2,361 then, 7,013 raw now).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Lock attribution per money-path function (sell vs nonce vs fence-only) | Money-Path List Draft | Wrong token type on helpers; caught by typecheck once the token lands |
| A2 | Gray-zone classification (controlRoutes, dispatchAntiRugExit, scheduleConfirmBlocksGate, delegatesOnlyToImplementationSlot) | Money-Path List Draft | Operator rules at AC-15 |
| A3 | Placement of positionRef/positionDex/chainStop in `chain/`, minOut/exitAbort/walletNonceScan in `submission/` | Placement Proposal | Re-placement after moves (D-10 says costly); hence the checkpoint |
| A4 | The deferred-stream logger shape keeps every log line identical (level, fields, flush on exit) | Pattern 5c | Log/recording drift; re-probe in the plan |
| A5 | The next free decision-card ID for the poll-overlap ruling is OD-80 (highest existing card is OD-79; OD-12 has no card file) | Open Questions | Collision with a card in `proposed/`; check at plan time |
| A6 | `checkWalletBalance`'s `getBalance` and the MEV `healthCheck` calls are not already bounded by `RPC_TIMEOUT_MS` | NAC-9 | Extra or missing timeouts; verify in the Wave 3 plan |
| A7 | Commit types `move(27-NN)` / `split(27-NN)` are acceptable to the operator | Pattern 1 | Cosmetic |

## Open Questions (RESOLVED)

All eleven are resolved: Q1 to Q10 by the operator before planning (27-CONTEXT.md D-14 to D-23), and Q11 by plan 27-01 (cards committed before any `behavior:` commit cites them).

1. **Logger init (AC-21/AC-22).** **RESOLVED: D-15.** The logger is an import-time effect (exit listener, `LOG_LEVEL` read), and AC-22's list leaves it out.
   - Recommendation: add `initLogger()` to the init set with the deferred-root shape (5c), keeping today's per-entry `LOG_LEVEL` hold-back.
2. **D-08 "call sites unchanged" vs exported consts.** **RESOLVED: D-16.** `exitConfig` (exported const), the raw `db` export and `_sessionCleanupTimer` cannot keep their exact shape behind a guard.
   - Recommendation: delegates for the 74 statements (unchanged call sites), `requireDb()` for the raw `db` (few importers), and a getter delegate for `exitConfig`.
3. **The fourth unguarded loop (provider.ts:866 WS health check).** **RESOLVED: D-18.** The poll-overlap ruling ("the D-33 skip rule for every loop") covers it, but the SPEC lists three.
   - Recommendation: guard it in a `behavior:` commit citing the poll-overlap card; re-surface it to the operator (D-STOP-THE-LINE premise rule).
4. **AC-44 "snipe cannot reach public submission".** **RESOLVED: D-19.** Snipe → arm → exit → public-fallback sell is legitimate, so a literal reachability rule fails.
   - Recommendation: define "public submission" as the public **buy** leg module(s), put the deliberate buy's public leg in its own module, and use a `reachable` rule from `execution/snipe*` to it, plus a direct-import ban to `submission/mev/passthrough` (§4.1 R-PRIVATE-SNIPE).
5. **R-SIGN "signer modules".** **RESOLVED: D-23.** Which modules form "the nonce-authority signer" set (dependency-cruiser import rule), and does the census gain an allowed-file check?
   - Recommendation: the set is the post-move homes of today's 15 locked sites. Add a file-set assertion to the census output check.
6. **Grace force-exit timer vs AC-42 ordering.** **RESOLVED: D-17.**
   - Recommendation: the registry exempts a single "shutdown backstop" handle, disposed by process exit (it is unref'd), and AC-41's assertion excludes it by name. Or the operator accepts losing the backstop for the `closeDb` step.
7. **D-09 "no test file is edited" is falsified** **RESOLVED: D-14.** for the 37 `resetModules` re-import files.
   - Recommendation: allow a one-line `await initForTest()` after each re-import in those files (no assertion change), or have the shared setup also export a helper the harness uses. Needs an explicit operator amendment, because NAC-1 limits test edits in move/split commits and these edits are neither.
8. **Delete `guards/directEntry.ts`?** **RESOLVED: D-20.** Its only purpose is refusing a direct start of `bot.ts`, which no longer exists. Deleting it changes mainEntry tests (5) and (6).
   - Recommendation: delete it, with the test changes planned.
9. **`bindAntiRugArm` at import.** **RESOLVED: D-21.** It is an import-time action besides `registerSingleton`, and partial compositions (`scripts/deliberate-buy.ts`) depend on it being bound without an init.
   - Recommendation: keep it as a module-load binding (no I/O; AC-21's observable list is clean) and record it as a named exception at D-10. Moving it into an init risks an unbound arm in partial compositions.
10. **AUD-API-012 units.** **RESOLVED: D-22.** The exit poll quotes `probePricePerToken` (a 1/1000 probe per token), while the broadcast quotes `queryPrice(held)` (exact wei for the full amount). A reused probe price × held is the same type and unit (AC-38) but not the same valuation (price impact). `ExitStateData` today has no "last quote + timestamp" field.
    - Recommendation: add an in-memory `lastQuote { pricePerToken, at }` written by the exit poll in the AUD-API-012 behavior commit (no new RPC, so recordings keep their RPC order), and show the operator the valuation difference.
11. **Decision-card IDs.** **RESOLVED: plan 27-01.** `check:commits` requires every cited OD to exist as `.planning/audit/decisions/OD-<n>.json` in the commit's own tree [VERIFIED: check-commit-taxonomy.ts:97, 283]. The OD-12 card, the poll-overlap card (new ID) and OD-63's "decided" update must be committed before any `behavior:` commit cites them.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node (by absolute path) | everything | ✓ | v26.15.0 | — |
| dependency-cruiser | STRUCT-05 | ✓ | 18.9.1 (`node_modules/dependency-cruiser/bin/dependency-cruiser.mjs`) | — |
| TypeScript 6 alias / TS 7 | gates / typecheck | ✓ | 6.0.2 / 7.0.2 | — |
| ESLint + typescript-eslint | size cross-check | ✓ | 10.17.0 / 8.76.0 | — |
| Vitest + coverage-v8 | tests, AC-16 | ✓ | 5.1.2 | — |
| zod | QUAL-04 | ✓ (hoisted, marked dev) | 4.6.7 | — |
| pino | logger | ✓ | 10.4.0 | — |
| Hardhat fork (`npm run test:fork`) | AC-50 operator run | operator machine | — | none (operator step) |

**Missing dependencies with no fallback:** none. **Note:** the npm bin name is `dependency-cruiser.mjs` (not `dependency-cruise.mjs`). Scripts calling it by path must use the right file.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2 (projects: unit, integration, realpath, fork) |
| Config file | `vitest.config.ts` (per-project `setupFiles`; `test/rails/setup.cjs` first) |
| Quick run command | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; node node_modules/vitest/vitest.mjs run --project <unit\|integration\|realpath> <files>` |
| Full suite command (wave gate) | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; npm run test:unit && npm run test:integration && npm run test:realpath && npm run check:recordings-compared && npm run check:commits && npm run check:smoke && npm run check:census` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| STRUCT-01 | 13 domains only, no `utils/` (AC-1/2) | unit (AST/dir walk) | `node node_modules/vitest/vitest.mjs run --project unit test/unit/domainLayout.test.ts` | ❌ Wave 0 |
| STRUCT-02 | ≤400 code lines (AC-11/12) | gate script + self-test | `node scripts/check-sizes.ts --files` | ❌ Wave 0 |
| STRUCT-03 | pure-move / split (AC-5–8, D-04) | gate script per commit | `node scripts/check-restructure-commit.ts --rev HEAD` | ❌ Wave 0 |
| STRUCT-03 | mock specifiers resolve (AC-4) | gate | `npm run check:vi-mock` | ✅ |
| STRUCT-04 | no import side effects (AC-21) | integration (railed child per module) | `node node_modules/vitest/vitest.mjs run --project integration test/integration/importSideEffects.test.ts` | ❌ |
| STRUCT-04 | named errors before init / second init (AC-23/24) | unit | `… --project unit test/unit/initGuards.test.ts` | ❌ |
| STRUCT-04 | NAC-6 lock first | unit (child) | `… --project unit test/unit/mainEntry.test.ts` | ✅ (rewrite 4–6) |
| STRUCT-05 | depcruise rules + zero-module refusal (AC-44/45) | gate script | `node scripts/check-deps.ts` | ❌ |
| STRUCT-06 | ≤120 code lines per function (AC-13) | gate script | `node scripts/check-sizes.ts --functions` | ❌ |
| STRUCT-06 | AC-16 branch coverage per money-path fn | one-time measurement | `node node_modules/vitest/vitest.mjs run --project realpath --coverage --coverage.include=<file> <tests>` | ✅ tool |
| QUAL-04 | env ban (AC-26), schema sync (AC-27), alias (AC-28), blanks (AC-29) | unit | `… --project unit test/unit/envBan.test.ts test/unit/envExampleSpecs.test.ts test/unit/envExampleReadSync.test.ts` | partial |
| QUAL-04 | env recordings equal (AC-32) | realpath | `… --project realpath test/realpath/env/envMatrix.test.ts` | ✅ (harness change, Pitfall 9) |
| QUAL-05 | timer ban + async-interval ban (AC-40/36) | unit (AST) | `… --project unit test/unit/timerBan.test.ts` | ❌ |
| QUAL-05 | skip/finally/drop (AC-33–35), NAC-9 hung RPC | unit (fake timers) | `… --project unit test/unit/app/periodicChecks.test.ts` | ❌ |
| QUAL-05 | zero live timers after shutdown (AC-41) | integration (child) | `… --project integration test/integration/shutdownTimers.test.ts` | ❌ |
| AC-47–49 | invariant tests unchanged; census ≥17 | existing | `npm run check:census` + the ordering/identity tests | ✅ |

### Sampling Rate
- **Per commit:** the move/split check, `npm run typecheck`, `npm run check:vi-mock`, and the changed code's own tests (SPEC test-run economy).
- **Per wave gate:** one full run with recordings compared + `check:commits`, `check:smoke`, `check:census` (one agent).
- **Phase gate:** full gate green + size and depcruise gates blocking, then the D-13 findings batch, then the operator fork run (AC-50).

### Wave 0 Gaps
- [ ] `scripts/move-module.ts` (codemod) and `scripts/check-restructure-commit.ts` (pure-move + split + await count), each with a self-test fixture set
- [ ] `scripts/check-sizes.ts` (+ fixtures: 400/401, 120/121, blank-in-template, trailing comment, JSDoc, IIFE, nested)
- [ ] `scripts/check-deps.ts` wrapper (zero-module refusal) and the AC-45 fixture folder
- [ ] D-12 AST ban tests (env, timers, async intervals) with non-empty-scan guards. They identify the registry/config by exported symbol or directory, never a named `src/` file (AC-37 gate: a directory walk is not a named read; `codeQuality.test.ts` and `ethersV5PatternsAbsent.test.ts` pass with no allow-list entry) [VERIFIED: sourceTextGate.test.ts:1-60, 542-563]
- [ ] Shared init setup file + realpath `world.ts` init
- [ ] CI steps in `.github/workflows/test.yml` for the size and depcruise checks (blocking; size-function step only from the decomposition wave's end)

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no change (dashboard auth moves timer only) | existing session store |
| V3 Session Management | yes (session cleanup timer → init + registry) | existing TTL sweep, now disposed at shutdown |
| V4 Access Control | no | — |
| V5 Input Validation | yes | zod 4.6.7 schema for every env key; refusal names the key (AC-29) |
| V6 Cryptography | no change | ethers signing unchanged; nonce lock token (D-03) |
| V7 Error Handling & Logging | yes | NAC-8: refusals/WARNs name secret keys only (`isSecretSettingName`); zod `reportInput` off |
| V14 Configuration | yes | single config reader; `.env` loaded once; precedence shell > `.env` > default |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Secret value echoed in an env refusal | Information disclosure | Message builders take the key only; test with malformed secret values (NAC-8) |
| Nonce race from a helper called outside the lock | Tampering (money) | D-03 token types + fence rule + census transitivity |
| Snipe buy sent publicly | Tampering (money) | R-PRIVATE-SNIPE reachability to the public buy leg (Open Q4) |
| Hung poll tick silences the wallet-floor check | Denial of service | In-flight guard + bounded awaits (NAC-9) |
| Test or tool reaching the live DB | Tampering | SAFE-02 rails, `assertNotProdDbUnderVitest` kept in `initDb`, preflight probe copy (AC-25) |

## Sources

### Primary (HIGH confidence)
- Live tree measurements: TS 6 compiler-API scans (sizes, functions, top-level statements, env refs, timers), ESLint 10.17 run, dependency-cruiser 18.9.1 JSON run, `check-signing-census --print`, all at `ea25ab33`.
- Probes this session: pino 10.4.0 listener/child-level behavior, `process.getActiveResourcesInfo()` and unref, zod 4.6.7 coerce/preprocess/issue input, depcruise zero-module exit code.
- Files read: 27-CONTEXT.md, 27-SPEC.md, REQUIREMENTS.md, ARCHITECTURE.md §2.3–6.8, `vitest.config.ts`, `.dependency-cruiser.cjs`, `.github/workflows/test.yml`, `eslint.config.mjs`, eslint `max-lines*.js`, vitest dist mock proxy and hook types, and the `src/` lines cited inline.
- Context7 `/sverweij/dependency-cruiser` (v18.9.0 rules-reference: reachable, dependencyTypesNot, group matching, via-only-for-circular).
- Context7 `/vitest-dev/vitest` (setupFiles per file, collect order, mock queue order, beforeAll signature).
- Context7 `/colinhacks/zod` v4.6.7 error-customization.

### Secondary (MEDIUM confidence)
- ARCHITECTURE.md placement rationale (2026-11-06; predates the Phase 24 modules).

### Tertiary (LOW confidence)
- Money-path lock attribution and gray-zone classification (A1, A2).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Every tool is installed and its version verified; zod legitimacy OK.
- Measurements: HIGH. Reproduced the SPEC to the line; deltas explained.
- Architecture/placement: MEDIUM. Graph-derived, but needs the D-10 ruling.
- Seam design: MEDIUM. Mechanisms probed, but Open Q1, Q2, Q6 and Q7 need operator rulings.
- Pitfalls: HIGH. Each is backed by a probe or a file read this session.

**Research date:** 2026-12-15
**Valid until:** 2027-01-14 (stable toolchain, pinned versions). Re-run the size counter and the graph dump at plan time and after each wave.
