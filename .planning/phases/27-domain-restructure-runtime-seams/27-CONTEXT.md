# Phase 27: Domain Restructure & Runtime Seams - Context

**Gathered:** 2026-12-15
**Status:** Ready for planning

<domain>
## Phase Boundary

Every `src/` file moves into the 13 domains (`infra`, `config`, `chain`, `safety`, `risk`, `submission`, `exit`, `anti-rug`, `execution`, `detection`, `ops`, `api`, `app`), and `src/utils/`, `src/env/`, `src/guards/`, `src/bot.ts` and `src/main.ts` are gone. The bot starts with `node src/app/main.ts`. All 16 oversized files and all 29 functions over 120 code lines are broken up, money-path ones under OD-12 (decompose). The 400-line file check, the 120-line function check and the dependency-cruiser rules block CI. Imports have no side effects behind explicit `init()`. One config module built on one typed schema (OD-63, typed-schema) is the only reader of `process.env`. No poll loop overlaps itself, and a disposables registry owns every timer. Trading behavior is unchanged except for the named `behavior:` commits, and one operator fork run passes on the final layout.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**14 requirements are locked.** See `27-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `27-SPEC.md` before planning or implementing. Requirements are not duplicated here. This discussion amends the SPEC in two places (D-10, D-13), and the post-research rulings amend it in four more (D-15/D-21, D-17, D-18, D-19/D-23) and amend D-08/D-09 (D-14, D-16, D-21); see "Traceability edits this phase makes" below.

**In scope (from SPEC.md):**
- Moving and splitting every `src/` file into the 13 domains. That includes `src/env/` (into `config/`), `src/guards/` and the top-level files, and updating every importer, `vi.mock` specifier and child-process path in `test/` and `scripts/`.
- Building the pure-move and split checks the restructure commits are judged by.
- Bringing all 16 oversized files under 400 code lines, not only the five STRUCT-02 names.
- Breaking up all 29 functions over 120 code lines: the money-path ones under OD-12's proof, the others as ordinary behavior-neutral refactors.
- The file-size, function-size and dependency-cruiser checks as blocking CI steps.
- Explicit `init()` for the database, `.env`, statements, the exit config, the session-cleanup timer and the `package.json` read. AUD-API-011 is recorded fixed.
- The typed config schema and module under OD-63, including scripts reading bot settings through it. AUD-DB-011 and AUD-DB-016 are recorded fixed.
- In-flight guards on the three unguarded loops and the AUD-API-012 broadcast fix (recorded fixed).
- The disposables registry and the zero-timers-after-shutdown test.
- Recording OD-12 (decompose), OD-63 (typed-schema) and the poll-overlap ruling as decided in `.planning/audit/decisions/`, with the SPEC as the ruling reference, so `behavior:` commits can cite them.
- Two operator checkpoints, one for the money-path list (with unreachable branches) and one for the dependency matrix, plus one operator fork run at the end.
- Start-command updates (the `start` npm script, `scripts/deliberate-buy.ts`, the Ctrl+C proof entry, CI, `docs/` start and stop instructions, STATE.md) in the plan that moves the entry point.

**Out of scope (from SPEC.md):**
- `strictTypeChecked` lint burn-down, promise fixes and typed bindings: Phase 28. Phase 27 doesn't make ESLint as a whole blocking; only the two size checks block.
- Rewriting mechanism-mock tests, the mock ban, property tests and coverage floors: Phase 28. Phase 27 measures branch coverage only once per money-path function, for OD-12.
- Other S2–S4 findings, the relay client, the dashboard upgrade and the scripts audit: Phase 29. `dashboard/` is not touched, and its message contract is frozen.
- `LOG_LEVEL` honored from `.env` (OD-10): Phase 29. The config module keeps today's `LOG_LEVEL` behavior.
- Editing file:line references inside comments. Old-path citations in comments stay as history; Phase 31 moves rationale into docs and ADRs.
- Re-running the operator Ctrl+C proof.
- Re-fixing AUD-BUY-038 or AUD-ANTIRUG-007, both fixed in Phase 24. Phase 27 only keeps their tests unchanged.
- Changing any env key's default or range, any trading threshold, or the database schema (stays at version 18).
- Hardhat, contracts and the checker redeploy: Phase 30. CI gates beyond the three named in the SPEC, and the docs rewrite: Phase 31.

</spec_lock>

<decisions>
## Implementation Decisions

### Process (carried forward)
- **D-01 (carried from Phase 25 D-01 / Phase 26 D-01):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's "Order forced by the measurements" constraint (the 400-line check blocks only after the six functions over 400 lines are broken up; the function-size check blocks from the end of the decomposition wave; dependency-cruiser blocks once the matrix is approved), D-10's checkpoint position, and the full gate at the end of each wave. The ROADMAP's four waves are guidance, not a fixed split.
- **D-02 (carried from Phase 24 D-120 / Phase 25 D-02 / Phase 26 D-02):** No extra machinery beyond the SPEC's test-run economy. Each change runs its own tests, and the full gate runs once per wave. Each gate step uses the workflow's one agent. There are no per-commit full runs, no test matrices, no revert or redo proofs and no deliberate-break or mutation checks. Cutting machinery never cuts scope.
  - **Spelled out (operator, 2026-12-15, plan-check revision):**
    - Test tools get no permanent tests of their own. That covers the move codemod, the commit checker, the size counter and the dependency-cruiser wrapper. A one-time demonstration (a rule failing on a fixture, the size counter on its edge cases, a coverage measurement) is a command whose output goes in the plan SUMMARY.
    - A move, split or break-up commit runs only the split check, typecheck, `check:vi-mock`, and the tests that pin the code it changes. For a money-path break-up, that means the function's 27-24 characterization pins and its own direct tests.
    - Whole real-path test families (`AUD-BUY-*`, `AUD-EXIT-*`, `AUD-TX-*` and the like) run only in the wave gate's full suite, never per commit.
    - Each break-up commit also runs three quick static scans (no tests, about 30 s together): the signing census, the dependency rules (`check:deps`) and `format:check`. Operator's answer (2026-12-15): "Keep all three (Recommended)". Each catches its problem (a signing call outside its nonce lock, a forbidden import, packed lines under NAC-4) on the commit that causes it.
  - **Plan sizes (operator, 2026-12-15):** The operator accepted the planner's plan sizes. There is no re-slicing for GSD's 100K smart-zone estimate, because the size comes mostly from reading the oversized files themselves (`bot.ts` is 7,013 lines).

### Lock-safe helpers (operator, 2026-12-15)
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

### Config module (operator, 2026-12-15)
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

### init() seam shape (operator, 2026-12-15)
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

### Placement and matrix timing (operator, 2026-12-15)
- **D-10 (AC-43 checkpoint position):** The SPEC's single matrix checkpoint comes before the first move. Operator's answer: "Before first move (Recommended)".
  - It covers every current `src/` file mapped to its domain, the planned split modules, the helper-fence pattern (D-03), and the matrix from ARCHITECTURE.md §4.1 with each difference and its reason.
  - ARCHITECTURE.md §3 (2026-11-06) places most of the original files. About 30 files added since have no place yet, among them `txSettle`, `exitBudget`, `privateApproval`, `walletNonceScan`, `lockShare`, `exitAbort`, `emergencyJob`, `circuitBreaker`, `chainStop`, `twoStageShutdown`, `processLock`, `singleton`, `directEntry`, `nodeFloor`, `envNumber`, `loadEnv`, `dbPath`, `dbSchema`, `dbUpgrade` and `redact`. The planner re-measures with the live tree.
  - Files move once, into approved places.
  - If a later split or break-up needs an edge the approved matrix forbids, the executor stops and brings that edge to the operator. It does not reshape code silently and does not add a path exception (NAC-4). AC-43's "one checkpoint" is the normal case, and an unforeseen-edge stop rules on that edge only.
  - **Reversibility:** costly. Re-placing files after the moves means a second round of pure-move commits and specifier updates.
- **D-11 (test layout):** Test files stay where they are. Only import specifiers, `vi.mock` specifiers and child-process paths change. Operator's answer: "Leave tests in place (Recommended)".
  - Test reorganization belongs to Phase 28's rewrite.
  - Recording paths, `check:recordings-compared` and the AC-37 test allow-list keep their paths.

### Ban enforcement (operator, 2026-12-15)
- **D-12:** Three bans are enforced by unit-project tests that parse `src/` with the TypeScript compiler API (the TS 6 alias, as the signing census does), not by a regex. Operator's answer: "AST unit tests (Recommended)".
  - The bans: AC-40 (no bare `setTimeout`/`setInterval` outside the registry module), AC-26 (`process.env` only under `src/config/`, and no `process.env.X!` anywhere outside it) and AC-36 (no `setInterval` with an async callback and no in-flight guard).
  - CI already blocks on `test:unit`, so they block from the commit they land in. No new CI step is added, and the SPEC's three-step CI scope is unchanged.
  - They catch `globalThis.setTimeout`, aliases, `timers/promises` and `setImmediate` forms. Each has a non-empty-scan guard, as the census and `test/unit/ethersV5PatternsAbsent.test.ts` do.
  - Precedent: `test/unit/codeQuality.test.ts` (INFRA-01, whole-`src/` scan in the unit project). The researcher confirms that the AC-37 standing gate (no test reads a named `src/` file) accepts a whole-tree scan, as it does for that precedent.
  - Note: ARCHITECTURE.md R-ENV also allowed `chain/registry.ts` to read `process.env`. The SPEC (AC-26) tightened that to `src/config/` only.

### Mid-phase bugs (operator, 2026-12-15)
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

### Post-research rulings (operator, 2026-12-15, during /gsd-plan-phase 27)
Research (`27-RESEARCH.md`, Open Questions 1–10) found facts that conflict with D-08, D-09 and the SPEC's wording. Each was put to the operator before planning. Every answer was the recommended option.
- **D-14 (amends D-09, "no test file is edited"):** The 37 test and helper files that call `vi.resetModules()` and re-import (RESEARCH Pitfall 2) each get one `await initForTest()` line after each re-import. Operator's answer: "One init line (Recommended)".
  - The line goes in its own test-harness commit, never a move, split or break-up commit, with no assertion or expected-value change.
  - The real-path harness (`test/realpath/harness/world.ts` `loadGraph`) calls the init sequence itself after its dynamic imports, and the real-path project leaves init to the harness. So the AC-47 invariant tests (`identity.test.ts`, `boot.test.ts`, …) still change only in specifiers, and only in move commits.
  - A lazy auto-init stays rejected (D-ROLLBACK).
  - **AC-47 files (operator, 2026-12-15, plan-check revision):** An AC-47 invariant test file may also carry D-14's one `await initForTest()` line after a re-import. The line goes in its own test-harness commit, and assertions and expected values never change. The commit checker's invariant-file rule accepts exactly that line shape outside move commits, and the file stays on the invariant baseline with its test count checked at every gate. Operator's answer: "Allow the init line (Recommended)". Today one file is affected: `test/integration/anti-rug/wsReconnectBackfill.test.ts`, which asserts `listenerCount` and calls `vi.resetModules()`. The ordering tests reach `bot.ts` through `world.ts`, so the D-10 bot-view repointing does not touch them. The one `import { initForTest } ...` line that the init line needs is allowed too. Operator's answer: "Allow the import (Recommended)". Any other edit to an AC-47 file outside a move commit is still a stop.
- **D-15 (logger init; amends AC-21/AC-22):** The logger joins the init set as `initLogger()`, using the deferred-root design (RESEARCH Pattern 5c). Operator's answer: "Add initLogger (Recommended)".
  - At import, the root logger is created with an output that is not connected yet, and the ~30 `logger.child()` calls at module load stay as they are. That registers no exit listener and writes no log line, so AC-21's observable list stays clean. The inert root and the child calls are recorded as a named exception to "registerSingleton is the only import-time action".
  - `initLogger({ level })` sets the level and connects `pino.destination(1)`, which brings back today's exit flush. It keeps today's per-entry `LOG_LEVEL` hold-back (OD-10 stays Phase 29).
  - A log write before `initLogger` throws the named not-initialized error (AC-23).
  - The plan re-checks that log lines stay identical (level, fields, flush on exit) before committing to the design.
- **D-16 (amends D-08, "call sites unchanged", for two exports only):** Operator's answer: "requireDb + stand-in (Recommended)".
  - The raw `db` export becomes `requireDb()`. The call sites that change are `src/api/routes/controls.ts`, `test/realpath/harness/world.ts` and the three migration tests that read `dbModule.db` (`exitFailedHeldMigration`, `lpBaselineMigration`, `pauseStateMigration`). Nothing on the money path changes.
  - `exitConfig` becomes a read-only stand-in object with the same fields, checked against init, so its readers (`api/helpers/positions.ts`, `api/routes/chains.ts`) don't change.
  - The 74 prepared statements and transactions become stand-ins with the same method surface, so their call sites don't change.
- **D-17 (amends AC-42, one exception):** The shutdown force-exit timer (`twoStageShutdown.ts`, armed before cleanup so a hung cleanup still exits) is a named "shutdown backstop" in the disposables registry. Operator's answer: "Exempt the backstop (Recommended)".
  - It is not disposed before `closeDb`. It stays unref'd and ends with the process.
  - The zero-live-timers check (AC-41, plus the registry's own live count, since `getActiveResourcesInfo()` cannot see unref'd timers) excludes it by name. Every other timer is still disposed before the database closes.
- **D-18 (amends the SPEC's loop list, R9 / AC-33):** The fourth unguarded loop, the WebSocket health check (`provider.ts:866`, `() => void this.#checkStale(...)`), gets the same in-flight guard in a `behavior:` commit citing the poll-overlap card. Operator's answer: "Guard it (Recommended)".
  - AC-34 and AC-35 apply to it.
  - The AC-36 ban catches `() => void asyncFn()` callbacks and named function references, not only `async` arrows (RESEARCH Pitfall 16).
- **D-19 (amends AC-44, the snipe rule):** "Public-mempool submission" means the public **buy** leg. Operator's answer: "Public buy leg only (Recommended)".
  - The deliberate buy's public leg moves into its own module, and a `reachable` rule blocks any path from the snipe handlers to it. A direct-import ban stops snipe code importing `submission/mev/passthrough` (ARCHITECTURE.md §4.1 R-PRIVATE-SNIPE).
  - The exit engine's public-fallback sell, reached through monitor arming, stays allowed.
  - No path exception is added (NAC-4 holds). The rule is shown failing on a fixture (AC-45).
- **D-20 (directEntry):** `src/guards/directEntry.ts` is deleted, since `bot.ts` no longer exists and `app/main.ts` is the only entry point. Operator's answer: "Delete it (Recommended)".
  - `test/unit/mainEntry.test.ts` tests (4) to (6) are rewritten for `app/main.ts` as a planned test change, outside move commits (RESEARCH Pitfall 15).
  - NAC-6 (single-instance lock before anything stateful) stays tested.
- **D-21 (amends D-08, "registerSingleton is the only import-time action"):** `bindAntiRugArm` stays a load-time binding (no I/O). Operator's answer: "Named exception (Recommended)".
  - It is recorded at the D-10 checkpoint as a named exception next to `registerSingleton`, because partial setups such as `scripts/deliberate-buy.ts` depend on it being bound without an init.
  - AC-21's import-side-effect test still passes.
- **D-22 (AUD-API-012 valuation):** The dashboard broadcast values a position as the exit poll's last per-token probe price times the held amount. Operator's answer: "Accept probe value (Recommended)".
  - The exit poll writes an in-memory `lastQuote { pricePerToken, at }` in the AUD-API-012 `behavior:` commit. No new RPC is made, so recordings keep their RPC order.
  - Any other broadcast quote is bounded by a timeout.
  - The operator accepts that the displayed value ignores price impact, so it can read higher than a full sell for thin-liquidity tokens. This is display only; trading doesn't change, and the `dashboard/` message contract stays frozen.
- **D-23 (R-SIGN signer set, AC-44):** The approved signer set is the post-move homes of today's 15 lock-protected signing sites. Operator's answer: "Today's 15 sites (Recommended)".
  - The signing census gains a check that no signing call sits in a file outside that set.
  - The set is shown in the D-10 matrix review.

### Rulings recorded from the SPEC interview (2026-12-15)
The SPEC interview (27-SPEC.md Interview Log) ruled these before discussion. Plan 27-01 records each as a decision card through `set-ruling.ts`, so the `behavior:` commits that cite the cards find them decided in their own tree.
- **D-24 (OD-12; operator, 2026-12-15, SPEC interview round 1):** OD-12 is ruled **decompose**. The 27-SPEC.md Interview Log rows, verbatim:
  - Round 1, "does Phase 27 break up money-path functions (OD-12)?": "OD-12 ruled **decompose**: every file under 400 with no exemptions". Every file ends under 400 code lines, with no exemptions.
  - Round 1, "Which functions get the strict money-path treatment?": "**Everything that moves money** (signs, submits, settles, decides a buy/sell/approval, or runs inside the nonce lock); the planner lists them and the operator approves". Every function that moves money gets the strict money-path treatment.
  - Round 1, "What is the function size limit, and does it block?": "**120 code lines, blocking CI** from the end of decomposition".
  - Round 4, "What proof for OD-12 break-ups, given the Phase 24 cut of deliberate-break checks?": "**Pin + branch coverage**, measured once; no deliberate break".
  - Money-path functions are broken up only after the AC-15 list is approved and their branches are pinned by real-path tests. The order of effects, awaits and lock scopes stays unchanged (AC-17, AC-18). The ROADMAP success criterion 4 alternative, a recorded config override that scopes them out of the size gate, is not taken.
- **D-25 (OD-63; operator, 2026-12-15, SPEC interview round 2):** OD-63 is ruled **typed-schema** in Phase 27. The 27-SPEC.md Interview Log row, verbatim:
  - Round 2, "Build the config module on OD-63's typed schema now?": "OD-63 ruled **typed-schema** in Phase 27; AUD-DB-011/016 closed here".
  - AUD-DB-011 and AUD-DB-016 are closed in this phase and recorded fixed through the Phase 27 closure record.
  - D-05, D-06 and D-07 are the implementation: the one typed schema is built on zod 4, a malformed value's refusal keeps today's exact text, and zod 4.6.7 is pinned exactly in `dependencies`.
  - The change lands in `behavior:` commits citing OD-63.
- **D-26 (OD-80; operator, 2026-12-15, SPEC interview round 2 and D-18):** The poll-overlap ruling (ROADMAP candidate #21) is recorded as card OD-80, option skip-in-flight. The 27-SPEC.md Interview Log row, verbatim:
  - Round 2, "What happens to the unguarded async loops?": "**D-33 skip rule for all**, landed as `behavior:` commits citing the ruling".
  - It applies to the MEV health check, the mid-run wallet check, the dashboard broadcast and, per D-18, the WebSocket health check (`provider.ts:866`). Each guard lands in a `behavior:` commit citing OD-80; the broadcast's commit also cites AUD-API-012.
  - A tick that starts while the previous tick of the same loop still runs is dropped, not queued and not caught up, and is logged at debug with an `op` field. The in-flight flag is cleared in `finally` (AC-34, AC-35).

### D-10 checkpoint rulings
Plan 27-04's D-10 checkpoint (Task 2), held on 2026-12-16 before the first move. The orchestrator presented the checkpoint and, after the operator asked for plainer wording, put two questions. The question wording quoted below is the orchestrator's plain-language summary of the checkpoint, not text from 27-PLACEMENT.md, and the "(Recommended)" in the answer labels is the orchestrator's label. The answers are the operator's, verbatim. The D-NN numbers below are this phase's; the "D-33 skip rule" quoted in D-26 is an earlier decision, not D-33 here.
- **D-27 (D-10 approval of 27-PLACEMENT.md, AC-43; operator, 2026-12-16):** 27-PLACEMENT.md is approved as committed in `8a562631` (`docs(27-04): placement, split map and dependency matrix for D-10`), with no changes. Question: "Plan 27-04 wrote a map of where each bot source file moves (13 folders). Nothing has moved yet. The map has 9 small design choices, each with a recommended answer that keeps trading behavior and tests unchanged. Approve the map with all recommended answers?" Operator's answer: "Approve all (Recommended)".
  - The approval covers sections 0 to 8: the findings F1 to F13, the placement table (all 92 `src/` files), the split map, state ownership, the registration homes, surfaces and test impact, the dependency-direction matrix with its differences from ARCHITECTURE.md §4.1 (M1 to M8 and the new M9 to M13), the D-03 fence pattern, the D-23 signer set (15 census rows in 9 post-move modules), the named import-time exceptions E1 to E7 (section 7) and the move order.
  - Later plans follow 27-PLACEMENT.md where their own wording differs. An unforeseen forbidden edge found later is still brought to the operator as its own stop (D-10).
  - The same answer takes the recommended answer to every section 9 item except (d), which had its own question. D-28 to D-30 and D-32 to D-36 record them one by one; D-31 records (d).
  - The commit that records these rulings changes 27-PLACEMENT.md only in its status line and a ruling note under section 9.
  - Approving section 7 names E4, E6 and E7 as import-time exceptions too (E5 is D-32); 27-SPEC.md carries a dated note under AC-21.
- **D-28 (sub-ruling 9 (a), the start-command text; amends AC-20 and the SPEC Constraints Behavior line; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The recommended answer is taken:
  - One commit in 27-13 changes only the start-command text to `src/app/main.ts`: the three BOT STOPPED alerts (`bot.ts:4574`, landing in `app/orchestrator.ts`; `bot.ts:6925` and `:6961`, landing in `app/shutdown.ts`), the deliberate-buy usage line (`main.ts:65`) and the usage text in `scripts/deliberate-buy.ts`, plus the expected text in the four test files that assert it (`test/realpath/globalRejection.test.ts`, `test/realpath/triage/AUD-DB-042.test.ts`, `test/realpath/triage/fixtures/notifierFailedAlert.ts`, `test/unit/startCommandText.test.ts`; 27-PLACEMENT.md F12).
  - The commit cites OD-79 (decided: "name the D-07 start command"). No recording holds the text.
  - The direct-start refusals (`bot.ts:7010`, `guards/directEntry.ts:20`) are deleted with D-20, not edited.
  - 27-SPEC.md carries a dated note under AC-20 and under the Constraints Behavior line.
- **D-29 (sub-ruling 9 (b), the test-side view of the dissolved bot.ts and the six preflight mock factories; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The recommended answer is taken:
  - One test-only `test(27-12):` commit, before the first bot.ts split, adds `test/helpers/botModules.ts`. It exports `loadBotModules()`, which dynamic-imports every module in its `// restructure-composition-list` array and returns one object with a getter per member (live bindings stay live), and the type `BotModules`. The commit points `world.ts`'s `Graph.bot` and all 32 files of 27-PLACEMENT.md 5.4 at it. The list starts as `[src/bot.ts]`; each bot.ts split commit only adds the modules it creates (the 27-03 judge's composition-list rule).
  - One more test-only `test(27-12):` commit, before the `execution/affordabilityGate.ts` split, adds a `vi.mock`/`vi.doMock` of `src/risk/affordability.ts` with the same `checkEntryExitAffordability` stub to the six files of F6 (botWiring, deliberateBuyArmMonitoring, exitFailedHeldResume, noDoubleBuyReconcile, snipeFailClean, inclusionReconciliation). Their preflight mock stays as it is.
  - Neither commit changes an assertion or an expected value, and neither repoints a 27-INVARIANT-BASELINE.json file (none of the 32 or the six is on it).
  - Static type imports (AUD-BUY-011's `BuyHandlerOutcome`, twoStageSigint's `createTwoStageShutdown`) re-target in the split commit that moves the member.
- **D-30 (sub-ruling 9 (c), placements left to judgment; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The placements stand as written:
  - RESEARCH A3: `positionRef`, `positionDex` and `chainStop` in chain; `minOut`, `exitAbort` and `walletNonceScan` in submission.
  - New against RESEARCH: `newTokenAlert.ts` in execution (F4); `twoStageShutdown.ts` in infra (F7); `enforceEntryExitAffordability` in `execution/affordabilityGate.ts` with the check in `risk/affordability.ts` (F5); `exitBudget.ts` as its own public exit module (M11); `MintSocketProvider` in `infra/providers/socketTypes.ts`; and the module names in 27-PLACEMENT.md section 2.
- **D-31 (sub-ruling 9 (d), start commands outside the repository; operator, 2026-12-16):** Question: "After this phase the bot's start file moves from src/main.ts to src/app/main.ts. Do you start the bot from anything outside this code folder that names src/main.ts, such as a desktop shortcut, a .bat file, a Task Scheduler entry or a saved terminal command?" Operator's answer: "No, nothing outside".
  - 27-13 therefore has no outside-the-repository start command for the operator to update when the entry moves.
  - The second half of 9 (d), confirming that nothing runs the stale `dist/` folder, was not put to the operator as its own question. No operator answer about `dist/` is recorded. The facts on record: `dist/` is git-ignored (`.gitignore:45`), untracked (no tracked file under it) and holds an old CommonJS build, and the operator's answer above says nothing outside the repository starts the bot.
  - Any `dist/` handling is left to 27-13's plan text (27-13-PLAN.md has none when this is recorded).
- **D-32 (sub-ruling 9 (e), the exit-engine cycle (F1, R1); amends AC-21; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The recommended answer is taken:
  - REFACTOR R1, in its own commit in 27-10 before the exit splits: the monitor re-arm calls (`resumeExitMonitor`/`startExitMonitor` from `handleNonClosingExit`, `routinePausedSkip`, `rearmPollIfHeld` and `restoreHeldAfterReorg`) go through a load-time binding that the monitor registers, `bindExitMonitorArm({ resumeExitMonitor, startExitMonitor })`, the last statement of `src/exit/monitor.ts`.
  - It is the second such binding after `bindAntiRugArm` (D-21) and a named import-time exception (27-PLACEMENT.md E5).
  - It fails loudly with a named error if the binding is unregistered. The exit surface always loads the monitor, so it is always registered in production.
  - Behavior is unchanged when bound; the exit tests named in 27-10 and the re-arm pins judge the commit. No declared cycle and no module over 400 lines is needed.
- **D-33 (sub-ruling 9 (f), surfaces instead of new barrels (F2, F3, M2, M9); overrides 27-10 and 27-11 wording; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The recommended answer is taken:
  - There is no `src/exit/index.ts` and no `src/anti-rug/index.ts`. The exit surface is the registration home `src/exit/exitEngine.ts` (registration plus re-exports; the worker moves to `src/exit/worker.ts`). The detector surface is `src/anti-rug/detector.ts`.
  - anti-rug imports exit only through the exit surface, and only from `exitTrigger.ts` and `dryRunOutcomes.ts`. Each other split file keeps its own surface; no domain-wide barrel is added.
  - This overrides 27-10 Tasks 1 and 2 ("add `src/exit/index.ts` as a pure barrel", `world.ts` to the barrel, exitTrigger importing the full-sell module) and 27-11's `src/anti-rug/index.ts` and "Graph.detector is the anti-rug barrel". `world.ts`'s `Graph.exitEngine` and `Graph.detector` stay on the two homes, so `identity.test.ts:145` holds without an edit.
- **D-34 (sub-ruling 9 (g), state one module below its guarded home (F8); operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". Accepted as described:
  - The detector's `chainState` map moves to `src/anti-rug/chainState.ts` and the exit worker to `src/exit/worker.ts`, one module below their guarded homes. `registerSingleton` stays in the homes; no new guard names are added and the identity test's six names are unchanged.
  - A duplicate load through the home is still refused. A direct second import of the state module alone would not be refused; this limit is accepted.
  - `nonceAuthority`'s lock map and held store stay guarded.
- **D-35 (sub-ruling 9 (h), collections mutated from sibling fragments; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The splits stay verbatim and shared collections keep their sibling writers (for example `liveExitStates`, owned by `exit/liveState.ts`, is also changed with `.set`/`.delete` in `positionMemory.ts` and `monitor.ts`). The writers are listed in 27-PLACEMENT.md section 3 for review. No accessor REFACTOR is added for this.
- **D-36 (sub-ruling 9 (i), the fence and signer-set patterns; amends AC-44 as recorded by D-23; operator, 2026-12-16):** Operator's answer (the D-27 question): "Approve all (Recommended)". The recommended answer is taken:
  - The D-03 fence has the two-part form: `<name>.steps.ts` and `<name>.steps.<part>.ts` (lower-case `<part>`, for example `fullSell.steps.private.ts`), importable only by `<name>.ts` in the same folder and by its other `.steps` siblings (27-PLACEMENT.md 6.3). It is needed because `fullSellLocked` (722) and `settleUnderLock` (619) produce more than 400 lines of helpers.
  - A signing call that a Wave 4 break-up moves into its own function's fenced `.steps` helper keeps its signer-set status under the same census row, as long as it stays under the nonce lock (`locked` in the census). Such a move does not come back to the operator.

### Mid-execution rulings

- **D-37 (27-07 halt: guard tests that find a module by the one file exporting a name; operator, 2026-12-16):** 27-07 stopped before the env-spec, legacy config and final chain-registry splits. As placed (D-27), they make two guard tests fail without any behavior change: `test/realpath/env/envMatrix.test.ts` and `test/unit/envNumberScan.test.ts` find the settings modules and the parser with `moduleExporting` (exactly one exporting module) and credit env reads to those files only, so a surface plus its fragments looks like two exporters, and a read in a fragment (for example `DASHBOARD_API_KEY` in `config/requiredEnv.ts`) loses its label. 27-PLACEMENT.md section 5 had listed these splits' test impact as specifier-only. The orchestrator asked: Option A = one test-only commit teaches the helper that an entry file plus its private pieces count as one module (the approved R-FRAGMENT rule: a fragment importable only by its entry file); no assertion or recorded value changes, and the 136 env recordings must stay byte-identical to prove it; then the splits finish as approved. Option B = leave the three splits until 27-15 reworks the env harness. Operator's answer, verbatim: "A: fix the test helper (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - How it was applied: `test/helpers/sourceGraph.ts` gained `moduleGroup` (the entry plus every module that only group members import, to a fixed point, so a module any other module imports is never folded in) and `moduleGroupExporting`. The two tests use the group for the lookup, the read attribution, the AST inventory, the parser-frame skip and the rule (b) exemption; `envNumberScan` reads each spec table from the member that declares it, and its `parserFile` stays `src/config/envNumber.ts`. Both tests passed unchanged before any split (`309c03c4`).
  - The same cause showed in a third test, found by running the plan's named checks after the env-spec split: `test/unit/envExampleReadSync.test.ts` followed an import one hop, so a caller importing `readChainEnvSetting` from the `config/envNumber.ts` surface no longer reached its declaration in the fragment. It was handled under this ruling in its own test-only commit (`78c71571`), which follows named `export { x } from` lines to the declaring module. No assertion or list entry changed, and it passed unchanged before the split.
- **D-38 (27-22 halt: a comment-only edit to an AC-47 invariant file outside a move commit; operator, 2026-12-17):** Before the W3 gate, `node scripts/check-restructure-commit.ts --phase 27` judged 332 commits with one failure: `040589e` (`refactor(27-20): shutdown drains, then disposes the timer registry, then closes the database; ...`) changed `test/realpath/ordering/boot.test.ts`, an invariant file, outside a move commit (AC-47, D-14). The change is comment-only: the note near line 311 about the two 5-minute intervals, which the timer registry now disposes, went from 3 comment lines to 4; no code or assertion changed. The branch was not pushed and 35 commits follow `040589e`. The orchestrator asked: "The checker accepts only commit 040589e on only boot.test.ts, and only if the file is identical once comments are removed. History stays as it is, and the rule stays strict for everything else." Operator's answer, verbatim: "A: one pinned exception (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - How it was applied: `judgeInvariant` in `scripts/check-restructure-commit.ts` holds one pinned entry next to the rule (full SHA `040589e785ddf4f9ef43315e69e8e20da694af37`, path `test/realpath/ordering/boot.test.ts`). It passes only while the file at that commit and at its parent have the same TypeScript AST leaf tokens with comments left out, and prints `PASS invariant (pinned exception D-38, comment-only)`. Any other commit or file, or a code difference there, still fails. No list and no wildcard. No permanent test (D-02); the one-time demonstration is in 27-22-SUMMARY.md. Commit: `250c1b97`.
- **D-39 (AC-15; operator, 2026-12-17):** The AC-15 checkpoint of 27-23 (OD-12 sign-off) on 27-MONEY-PATH.md as committed in `451051af`: 29 functions over 120 code lines (19 money-path, 6 not money-path, and 4 gray-zone functions recommended as money-path: `controlRoutes` (Force Sell / Emergency Sell All), `dispatchAntiRugExit` (the anti-rug sell dispatcher), `scheduleConfirmBlocksGate` (the anti-rug wait-then-sell gate) and `delegatesOnlyToImplementationSlot` (the honeypot proxy bytecode check)), the lock each function's helpers need, and 31 branch points marked not reachable by the harness, each with its reason. The orchestrator asked: "Approve the money-path list from plan 27-23? It has 29 large functions: 19 money-path, 6 not, and 4 'gray' ones recommended as money-path (Force Sell / Emergency Sell All, the anti-rug sell dispatcher, the anti-rug wait-then-sell gate, the honeypot proxy bytecode check). 31 branches are marked unreachable, each with a reason. Approving commits plan 27-24 to writing real-path tests for about 460 untested branch points (88 of them in the 4 gray functions), as your AC-16 rule requires: likely several hours of agent work." Operator's answer, verbatim: "Approve all (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - How it was applied: the list stands exactly as committed in `451051af`. All four gray-zone functions are money-path, so no AC16 line was deleted (23 AC16 lines: 19 money-path and 4 gray). All 31 not-reachable ids are accepted, so no id was removed from any `unreachable=`. The 460 reachable gaps (372 in money-path functions, 88 in the gray ones) are 27-24's real-path test work (AC-16). The status line of 27-MONEY-PATH.md reads approved; 27-24's AC-16 check compares against the AC16 lines of the commit that records this ruling.
- **D-40 (AC-15 amendment, unreachable branches found by 27-24; operator, 2026-12-17):** After 27-24's six slices pinned all 23 AC16 functions with real-path tests, each function's AC-16 check still listed uncovered branch points outside the D-39 list. Every one was examined and none could be reached by a test; the batch (93 ids on 21 AC16 lines, 89 distinct source points: `signAndSubmit` repeats 3 of `FlashbotsMevStrategy.sendTransaction`'s ids and `signAndSettle` 1 of `PassthroughMevStrategy.sendTransaction`'s, being nested in them) lists each with a one-line reason, grouped in 5 kinds. The orchestrator asked: "The 6 test runs found 89 branch points in the money code that can't actually happen (each has a one-line reason, e.g. 'a database insert always returns a row id', 'the DEX type is always V2 or V3'). Accept them as 'can't happen' so the money break-ups can start? (2 of them will be covered by a test instead; a few others are covered by calling the function directly.)" Operator's answer, verbatim: "Accept all (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - Count per kind (ids on the AC16 lines, distinct source points in brackets), as listed in the batch / as added after the 2 pinned ids: a value the code itself always sets 44 (43) / 44 (43); an order of events the code's own sequencing rules out 23 (23) / 23 (23); a caller that always passes something (or never passes it) 11 (10) / 9 (8); a library or the chain that always answers the same way 11 (9) / 11 (9); a state only something outside the bot could cause 4 (4) / 4 (4). Total 93 (89) / 91 (87). `dispatchAntiRugExit` and `recordAttemptFromChain` had none.
  - Pinned instead (the batch's proposal, accepted): `submitWithReconciliation` 137:8 and 145:8 are covered by `test/realpath/characterization/bloxrouteStrategy.test.ts` (measured in slice 6), now on that line's `pins=` (commit `b3c899ce`); they are not on `unreachable=`.
  - Direct-call and stand-in arms accepted as pins (the batch's separate question; "Accept all" covers it): they run today's real code through the exported function with arguments the bot's own callers never send in that form, or through a stand-in for a library answer the harness cannot produce. Slice 1: `fullSellLocked` 535:8 (a V3 position with no fee tier, direct `executeFullSell`). Slice 4: `decideExitAttempt` 113:8's else (the same attempt decided twice at once), `executePartialSell` 248:8 (a V3 position with no fee tier, called directly). Slice 5: `snipeNewPair` 66:8 / `snipeNewV3Pool` 91:8 (no wrapped-native side), 70:4 / 96:4 (the launch event re-delivered after the buy), `snipeNewV3Pool` 117 (liquidity 'present') and 118:4 (no Mint in the pool's block), `decideIntent`'s three 'open' cases called with the boot pass's own arguments. Slice 6: `dispatchAntiRugExit` 237:72, 262:72, 383:68 (no signals) and 218:128, 273:31, 274:38, 275:43 (no options); `scheduleConfirmBlocksGate` 154:88 (no signals), 177:8's true arm (a provider wrapper refusing the block-listener install, AUD-ANTIRUG-037's method) and 51:4 (cited AUD-ANTIRUG-003, confirm blocks 0 on the loaded config); `delegatesOnlyToImplementationSlot`'s 38 crafted bytecodes through the safety bank's own `isMutableTokenForChain` call.
  - How it was applied: the 91 ids were added to their functions' `unreachable=` lists in 27-MONEY-PATH.md (sorted by line then column, as the existing lists are; no other token changed) and its status line carries the dated amendment; the batch is kept as `27-24-UNREACHABLE.md` in the phase directory, the durable record of each id's reason. The commit that records this amendment carries "record the AC-15 approval" in its message, so 27-24's AC-16 check (and the break-ups' re-runs) compare against these AC16 lines.
- **D-41 (27-26 halt: a split piece's own `.steps` module may not import the split's other pieces; operator, 2026-12-17):** 27-26 Task 2b (break up `scheduleConfirmBlocksGate`, 146 code lines) stopped as a D-10 stop before any edit. D-39 put its helpers in a fenced `src/anti-rug/signals/confirmGate.steps.ts` (lock "fence only"), but `signals/confirmGate.ts` is itself a piece of the detector split, and the R-FRAGMENT rule (`.dependency-cruiser.cjs` FRAGMENT_RULES) lets only the surface and the other pieces import a piece. A `.steps` module is not on that list, so `confirmGate.steps.ts -> src/anti-rug/detectorLog.ts` would be a violation. The same conflict would hit 7 later money-path break-ups whose functions live inside split pieces (`fullSellLocked`, `executePartialSell`, `executePublicFallbackSell`, `executePublicFallbackSellV3`, `pollExitStrategy`, `decideExitAttempt`, `recordAttemptFromChain`). The orchestrator asked whether a split file's own `.steps` modules count as part of that split. Operator's answer, verbatim: "Count .steps as the piece (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - What changes: in each `fragment-<file>` rule, the allowed importers of a split's pieces gain the `.steps` modules of that split's own files (the surface and each piece), matched with the existing `stepsOf` helper as the R-SIGN signer rule already does. Outsiders still cannot import any piece, and the steps-fence rule is unchanged, so only `<name>.ts` (and its other `.steps` modules) can import `<name>.steps*.ts`. One rule change in `.dependency-cruiser.cjs`, in its own `chore(27-26):` commit; it covers `scheduleConfirmBlocksGate` and the 7 later break-ups. No permanent test of the tool (D-02); the one-time demonstration is in 27-26-SUMMARY.md.
  - Reversibility: reverting that one commit restores the old rule; it would then refuse every `.steps` module of a piece that imports a sibling piece, so those break-ups would have to move such imports into the piece itself first.
- **D-42 (27-27 halt: only the helpers that use the nonce lock take its token; operator, 2026-12-17):** 27-27 (break up `settleUnderLock` and `submitWithReconciliation`) stopped at a decision checkpoint before any edit. The plan's must_haves say every extracted helper takes the `NonceLockHeld` token its function runs under, but neither function receives that token. `withNonceLock` (`src/infra/concurrency/nonceAuthority.ts`) makes the only token and hands it only to its op. `settleUnderLock` is called inside a `withNonceLock` body that ignores the token (5 src callers and 13 test calls, pins included) and finds its lock with `currentNonceLockScope(...)` (`txSettle.ts:172`), which returns the scope but not the token. With no lock it still polls and settles, and throws only when it would sign a replacement (`txSettle.ts:370`, the accepted unreachable U4). `submitWithReconciliation` runs with no lock in 14 direct test calls and reads the lock only for the buy-yield and sell step-aside checks (`reconciliation.ts:165`, `:234`); its signing is in the strategy's own submit function. The orchestrator asked how the helpers get the token. Operator's answer, verbatim: "Only lock-using helpers (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - What changes: the `NonceLockScope` that `currentNonceLockScope` returns also carries `held`, the same token `withNonceLock` already made for that hold (no token is made anywhere else, and no cast). This is one `refactor(27-27):` commit in the lock module, before the break-ups, run with the lock module's own tests, typecheck and the census.
  - Only the helpers that use the lock take the token: those that sign, replace, lend the nonce, step aside or yield. They get it from the scope right after today's own lock checks (or as a parameter where the function already has it), so a call from outside the lock does not compile. Helpers that only read the chain, log or alert are fenced (a private `.steps` module) but take no token.
  - No behavior change: the paths with no lock behave exactly as today, and no test is edited.
  - It matches 27-MONEY-PATH.md line 12 ("A helper that needs a lock takes the token as a parameter") and applies to the later money-path break-ups 27-28 to 27-32 too. It replaces the stricter "every helper takes the token" wording in 27-27's must_haves.
  - Reversibility: reversible. Undoing it removes `held` from the scope and the token parameter from the lock-using helpers; the fence stays.

- **D-43 (27-33 halt: register the three D-13 findings in the audit register; operator, 2026-12-18):** The W4 gate run at `b5296a87` ended GATE_FAIL=1 on two steps only, `check.ts --stage triage` and `check.ts --stage phase24 --through-wave D`, each with the same 3 failures: the `knownBug` calls `F27-API-001` (test/realpath/characterization/controlRoutes.test.ts), `F27-BUY-001` (deliberateBuyBody.test.ts) and `F27-TX-001` (settleUnderLock.test.ts) sit outside the evidence zone `test/realpath/triage/**/<finding ID>.test.ts`, and a register finding ID must be `AUD-<AREA>-NNN` (`lib.ts` `ID_RE.finding`), so an F27 ID can never qualify. The calls came in with 27-24, after the W3 gate; CI and the per-plan fast checks do not run the register checks, so the wave gate was the first run to see it. Every other gate step passed. Not a bot bug and not capital: a conflict between D-13's "knownBug test" wording and the Phase 23 register rule. The orchestrator asked how to resolve it (options: plain assertions in the pins; register the findings; teach check.ts a Phase 27 finding form). Operator's answer, verbatim: "Register them (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - What changes: the three findings are added to the audit register as `AUD-<AREA>-NNN` entries, as Phase 25 registered AUD-DB-047 (`01aac6ac`), each taking the next free number of its area after the range 24-31-PLAN.md pre-assigned, with its F27 ID recorded in the finding as an alias. Each finding's knownBug proof moves to `test/realpath/triage/<AUD-ID>.test.ts` (the same harness, the same assertion and the same recorded values), and gets the triage record the checker requires of a cited finding (outcome confirmed, written by `set-triage.ts`). Each characterization (pin) case keeps a plain assertion of today's value in the same case, so the branch it covers stays pinned and the pin file's case count and coverage are unchanged.
  - Not ruled here: 27-34 rules each finding like any other D-13 finding (fix now in a `behavior(27-findings)` commit, or assign to a later phase). No checker, no recording and no other test changes; nothing is fixed.
  - Reversibility: reversible. Undoing it deletes the three finding files and the three triage tests and puts the knownBug calls back in the pins (which the register checks then refuse again).

- **D-44 (OD-81; operator, 2026-12-18, the 27-34 findings batch):** Card OD-81 is AUD-API-041 (alias F27-API-001, S3, capital none): `POST /api/controls/pause` with no JSON body answers 500 and buying is not paused (27-FINDINGS.md Group 1, `c3309943`). The orchestrator asked one question listing the four Group 1 cards: each card selected is fixed now, each card left unselected goes to Phase 29. Operator's answer: OD-81 selected, with OD-83 and OD-84 ("OD-81 (AUD-API-041), OD-83 (AUD-TX-068), OD-84 (AUD-DB-048)"), so OD-81 takes option `fix-now`. The question's wording and its "(Recommended)" labels were the orchestrator's, not the operator's.
  - What changes: the pause route treats a missing body as an empty one, so a bodyless pause pauses buying with the route's defaults (pausedBy `manual`, reason `manual operator pause`). Test first: the AUD-API-041 knownBug in `test/realpath/triage/AUD-API-041.test.ts` becomes a plain failing assertion of the correct behavior in a `test(27-findings):` commit, and the pin case in `test/realpath/characterization/controlRoutes.test.ts` flips with it; then one `behavior(27-findings)` commit citing OD-81 with `Fixes: AUD-API-041`, then the Phase 27 closure record (`set-triage.ts --phase 27`). No recording holds the pause route. The W4R gate runs once after all the fixes (D-13).
  - Reversibility: reversible.

- **D-45 (OD-82; operator, 2026-12-18, the 27-34 findings batch):** Card OD-82 is AUD-BUY-069 (alias F27-BUY-001, S2, capital none): on BSC, after the deliberate buy's private attempt misses and its nonce is cancelled, the public leg is signed on the used nonce and refused. Same question as D-44. Operator's answer: OD-82 not selected, which the question defined as assigning it to Phase 29, so OD-82 takes option `later-phase`. The question's wording and its "(Recommended)" labels were the orchestrator's, not the operator's.
  - What changes: AUD-BUY-069's `owner_phase` becomes `"29"` and its `od_ref` names OD-82. Its knownBug proof (`test/realpath/triage/AUD-BUY-069.test.ts`) and the plain pin in `deliberateBuyBody.test.ts` stay as they are. No code changes in Phase 27.
  - Reversibility: reversible.

- **D-46 (OD-83; operator, 2026-12-18, the 27-34 findings batch):** Card OD-83 is AUD-TX-068 (alias F27-TX-001, S3, capital none): when the anti-rug taker's transaction cannot be read, the settle's consumed-nonce scan ends `nonce-consumed` with no TAKEN OVER alert and the lender counts a failed exit. Same question as D-44. Operator's answer: OD-83 selected, so it takes option `fix-now`. The question's wording and its "(Recommended)" labels were the orchestrator's, not the operator's.
  - What changes: an undecided takeover in that scan returns no outcome, so the settle decides at the next check with the lock held, as it already does for an undecided receipt. Test first (the AUD-TX-068 knownBug becomes a plain failing assertion and the `settleUnderLock.test.ts` pin case flips with it), then one `behavior(27-findings)` commit citing OD-83 with `Fixes: AUD-TX-068`, then the Phase 27 closure record.
  - Reversibility: reversible.

- **D-47 (OD-84; operator, 2026-12-18, the 27-34 findings batch):** Card OD-84 is AUD-DB-048 (alias F-27-17-01, S4, capital none): `ENABLED_CHAINS` set to only spaces turns on no chain, while the rules say blank means eth. Same question as D-44. Operator's answer: OD-84 selected, so it takes option `fix-now`. The question's wording and its "(Recommended)" labels were the orchestrator's, not the operator's.
  - What changes: the shared chain-list parse trims before its fallback, so only-spaces means eth (eth then needs its keys, as an unset value does), and the deliberate-buy `--chain` check uses the same parse. Test first (the AUD-DB-048 knownBug becomes a plain failing assertion and the `od63Rules.test.ts` case flips with it), then one `behavior(27-findings)` commit citing OD-84 with `Fixes: AUD-DB-048`, then the Phase 27 closure record. The env recording has no only-spaces case.
  - Reversibility: reversible.

- **D-48 (H4, an EIP-1967 proxy that can rewrite its implementation slot through an unlisted function; operator, 2026-12-18, the 27-34 findings batch):** 27-FINDINGS.md Group 3 H4, a possible capital gap found read-only: the buy gate (`src/safety/honeypot/bytecodeScan.ts` `isMutableTokenForChain`) passes an EIP-1967 proxy token whose admin slot is zero and which is not a beacon proxy when its own code or its implementation can rewrite the implementation slot through an upgrade function whose selector is on neither selector list, so such a token could be bought and later switched to code that blocks selling. The orchestrator asked whether to reproduce and fix it now or register it for Phase 29. Operator's answer, verbatim: "Reproduce + fix now (Recommended)". The option said: write a real-path test that shows the gap; if confirmed, fix it test first in Phase 27 before the fork run. The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's.
  - What changes: D-STOP-THE-LINE handling (NAC-2: its own commits, never inside a refactor). A real-path triage test in the fake-node harness serves a crafted EIP-1967 proxy and shows whether today's gate lets it through. If it does, the finding is registered as the next free AUD ID of its area (capital, owner Phase 27), and a new card OD-85 records this ruling (option `fix-now`). The fix follows Phase 24 D-256 ("refuse upgradeable proxies"), failing closed: an EIP-1967 proxy is refused when its own code or its implementation can write the implementation slot by a path not proven safe. Every existing refusal and its reason text stay. Then come one `behavior(27-findings)` commit citing OD-85 with `Fixes: <AUD-ID>` and the Phase 27 closure record. If the test shows the gate already refuses the token, "not reproduced" is recorded with the evidence and nothing is fixed.
  - Reversibility: reversible.

- **D-49 (the rest of the 27-34 findings batch; operator, 2026-12-18):** The orchestrator asked whether to accept the recommended owner for every remaining item of 27-FINDINGS.md (Group 3 H1, H2, H3, H5 and the Group 2 items). Operator's answer, verbatim: "Accept all (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's. Each item takes its recommended owner:
  - H1 (cached answers around a sell's step-aside for an anti-rug exit, ethers' 250 ms request cache): Phase 29, together with H2 (same cause).
  - H2 (the public fallback sell's swap nonce read from the cache after a very fast approval): Phase 29, with H1.
  - H3 (MEV_CONFIRM_WINDOW_MS shorter than the buy's target span): Phase 29, which already owns the rule that closes it (Phase 24 D-626, carried by D-669); no change of owner.
  - H5 (a cancelled bloXroute sell attempt and the sell's public fallback): no action; the trace found no bug (the fallback reads the wallet's pending nonce, not the cancelled one).
  - Shutdown drains only buys, not sells (27-20 note): Phase 29, as a review item only (no bug was traced).
  - npm audit, cross-spawn 7.0.6 under eslint (dev tooling only): Phase 28.
  - Red-proof manifest rows (`partial-unsubscribes`, `antirug-entries-dropped`, `antirug-entry-required`, `antirug-entry-empty-description`) and F-27-13-1 (`red-proof-conversions.ts --self-proof`): stay with Phase 29 HYG-03.
  - Docs naming deleted files (`docs/ARCHITECTURE.md`, `docs/CONFIGURATION.md`): stay with Phase 31 (DOCS-01).
  - The register tool's phase-24 label on a Phase 27 confirmed record: Phase 29 teaches the register a Phase 27+ confirmed record. This ruling is the operator's approval that NAC-4 requires for that future checker change; the checker is not changed in Phase 27.
  - Preflight reads an unset `ENABLED_CHAINS` as no chain while the boot reads eth: Phase 29, with AUD-DB-041 (preflight and boot agree on the chain list).
  - BSC's 3000 ms block time in `src/chain/templates.ts`: Phase 29, checked when BSC is revisited.
  - Reversibility: reversible (owners only; no code changes).

- **D-50 (OD-86; operator, 2026-12-20, the Phase 27 code review findings):** Card OD-86 is AUD-BUY-071 (27-REVIEW.md CR-01, S2, capital LOSS): the buy gate passes an EIP-7702 delegated account as an immutable token. The orchestrator asked one question on 2026-12-20 about seven items together: the six findings of 27-REVIEW.md (CR-01, WR-01, WR-02, WR-03, IN-01, IN-02) and the security audit's open item T-27-34. Operator's answer, verbatim: "Fix all 7 now (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's. So OD-86 takes option `fix-now`.
  - What changes: D-STOP-THE-LINE handling (its own commits). `isMutableTokenForChain` refuses a delegation designator (exactly `0xef0100` and 20 bytes) as the token's code and as a resolved implementation's code, with the hit `eip7702-delegated-account` and its own log line (D-256, fail closed). Every existing refusal keeps its exact hits. A failing `test(27-findings):` commit comes first, then one `behavior(27-findings)` commit citing OD-86 with `Fixes: AUD-BUY-071`, then the Phase 27 closure record.
  - Reversibility: reversible.

- **D-51 (OD-87; operator, 2026-12-20, the Phase 27 code review findings):** Card OD-87 is AUD-BUY-072 (27-REVIEW.md WR-01, S3, capital none): the 27-32 break-up (`598e07af`) lost `submittedHash = realHash` in the V2 snipe, so a retry after a failed bookkeeping read no longer records the buy's gas. Same question and answer as D-50 ("Fix all 7 now (Recommended)"), so OD-87 takes option `fix-now`.
  - What changes: the assignment is restored in `src/execution/snipeV2.ts`, as V3 has it. Test first, with a V3 twin case. Then one `behavior(27-findings)` commit citing OD-87 with `Fixes: AUD-BUY-072`, then the closure record.
  - Reversibility: reversible.

- **D-52 (OD-88; operator, 2026-12-20, the Phase 27 code review findings):** Card OD-88 is AUD-TX-069 (27-REVIEW.md WR-02, S2, capital STRAND): an undecided anti-rug takeover holds the wallet lock without limit while the taker's transaction cannot be read. Same question and answer as D-50 ("Fix all 7 now (Recommended)"), so OD-88 takes option `fix-now`.
  - Correction: commit `3c2623c3` (AUD-TX-068, OD-83, D-46) says "The attribution deadline still bounds the wait". That is wrong, and so is card OD-83's "bounded by the settle's existing checks". The deadline was read only while the taker's receipt stayed hidden; once it was visible, nothing bounded the wait. The history is not rewritten; this record is the correction.
  - What changes: the undecided state is bounded by the attribution deadline (PUBLIC_TX_WAIT_MS from when the nonce was first seen consumed; a reorg that un-mines it starts the clock again). Then the settle ends `preempted-by-antirug` by the taker's hash, sends one TAKEN OVER alert that says the taker's transaction could not be read, and releases the lock. Both ways in are covered (the main receipt check and OD-83's consumed-nonce scan). One failed read is still decided at the next check (AUD-TX-068).
  - Caller check, for the case where the taker had in fact re-sent the caller's own transaction. A taker signs only an approval or a sell, so only an approval can be re-sent unchanged:
    - Approve-at-buy (`armPosition.ts` through `privateApproval.ts`) reads the allowance again and leaves any shortfall to the exit.
    - An exit's approval (`sellTx.ts`, the V2 and V3 fallbacks, the reset to 0) throws `ExitPreemptedByAntiRug`: no failed exit is counted, the position stays armed, and the next poll reads the allowance again.
    - A fallback sell cannot be re-sent by another op, because the token's sell lock is held. If it were, the balance is read again and a sold position closes.
    - The passthrough and deliberate buys, and the bloXroute cancel, are never equal to a taker's transaction. Their intents and exit attempts are decided from chain receipts.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-88 with `Fixes: AUD-TX-069`, then the closure record.
  - Reversibility: reversible.

- **D-53 (OD-89; operator, 2026-12-20, the Phase 27 code review findings):** Card OD-89 is AUD-TX-070 (27-REVIEW.md WR-03, S2, capital STRAND): the V2 and V3 fallback sells and the deliberate public buy release the wallet lock when their broadcast times out or fails in transport. Same question and answer as D-50 ("Fix all 7 now (Recommended)"), so OD-89 takes option `fix-now`.
  - What changes: passthrough's rule for a broadcast that may have been accepted (AUD-TX-039) moves into one helper under `src/submission/`, used there and at the three sends, so such a send goes on to the settle with the lock held. A refusal the node answered is rethrown as today. Passthrough's and bloXroute's behavior and log lines do not change.
  - Not covered: the four fallback approvals have the same gap. They are recorded in `deferred-items.md` as open for the operator.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-89 with `Fixes: AUD-TX-070`, then the closure record.
  - Reversibility: reversible.

- **D-54 (OD-90; operator, 2026-12-20, the Phase 27 code review findings):** Card OD-90 is AUD-DB-049 (27-REVIEW.md IN-02, S4, capital none): a whitespace-only `<PREFIX>_WS_URL` or `<PREFIX>_HONEYPOT_CHECKER_ADDRESS` is unset to the settings schema but a value to the chain registry. Same question and answer as D-50 ("Fix all 7 now (Recommended)"), so OD-90 takes option `fix-now`.
  - What changes: both reads in `src/chain/registry.ts` trim before their fallback, so a whitespace-only value means unset (D-19). Test first, then one `behavior(27-findings)` commit citing OD-90 with `Fixes: AUD-DB-049`, then the closure record.
  - Reversibility: reversible.

- **D-55 (27-REVIEW.md IN-01 and security item T-27-34; operator, 2026-12-20, the Phase 27 code review findings):** Same question and answer as D-50 ("Fix all 7 now (Recommended)"). Neither item changes the bot's behavior, so neither has a card.
  - IN-01: the doc comments of `liveExitState` (`src/exit/liveState.ts`) and `rebaselineLegacyState` (`src/exit/pollStrategy.ts`) move above their own functions, text unchanged.
  - T-27-34 (27-17's threat row): `scripts/audit-honeypot-checker.ts` takes the eth RPC URL from `resolveEthRpcUrl()`, and the invariant in `test/unit/config/od63Rules.test.ts` fails, by file and line, on any direct read of ETH_RPC_URL outside the config module.
  - Reversibility: reversible.

- **D-56 (OD-91; operator, 2026-12-20, the two open items of the Phase 27 code review fixes):** Card OD-91 is AUD-TX-071 (S3, capital STRAND): an approval whose public broadcast got no answer releases the wallet lock, the gap D-53 left open (the four fallback approvals, and the public approval in `src/submission/privateApproval.ts`). The orchestrator asked one question about the two open items in `deferred-items.md` "From the Phase 27 code review fixes". Operator's answer, verbatim: "Fix both now (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's, not the operator's. So OD-91 takes option `fix-now`.
  - What changes: the five approvals are signed first and then broadcast through `src/submission/broadcastSigned.ts`, so one whose broadcast times out or fails in transport goes on to its settle with the lock held. A refusal the node answered is thrown as today. The RPC calls, their order, the transaction fields and the settle options do not change.
  - Census: each approval stays a signing site in its own function and file, so the site count (17) and the signer set do not change, and no exceptions row is edited (D-36).
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-91 with `Fixes: AUD-TX-071`, then the closure record.
  - Reversibility: reversible.

- **D-57 (OD-92; operator, 2026-12-20, the two open items of the Phase 27 code review fixes):** Card OD-92 is AUD-DB-050 (S4, capital none): a whitespace-only `FLASHBOTS_AUTH_KEY` or `<PREFIX>_RPC_URL` passes the "is it set" checks of the chain registry and the preflight. Same question and answer as D-56 ("Fix both now (Recommended)"), so OD-92 takes option `fix-now`.
  - What changes: those reads, and the same form found in `BLOXROUTE_AUTH_HEADER`, trim first, so a whitespace-only value is unset (D-19) and the existing "missing" refusal appears. No value is logged.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-92 with `Fixes: AUD-DB-050`, then the closure record.
  - Reversibility: reversible.

- **D-58 (OD-93; operator, 2026-12-20, the re-review of the code review fixes):** Card OD-93 is AUD-TX-072 and AUD-TX-073 (both S2, capital STRAND), found by a review of the fix diff and confirmed by the orchestrator in our code and ethers 6.17.0. AUD-TX-072: the shared broadcast rule (D-53) takes errors for a refusal after which the node may hold the transaction. AUD-TX-073: a send whose broadcast got no answer and never reached a node is never sent again, and the wallet lock is held until a restart when no 12.5% higher bid fits. The orchestrator asked one question on 2026-12-20. Operator's answer, verbatim: "Finish it properly (Recommended)". The label, the question and the option's description were the orchestrator's, not the operator's; the description said: "Only a clear refusal from the node releases the lock, and the bot keeps re-sending the same signed transaction until it lands or is replaced. This also fixes the older public-send path." The three small items of D-59 and D-60 were included. So OD-93 takes option `fix-now`.
  - What changes, the rule: it is reversed. Only a proven refusal of eth_sendRawTransaction is thrown: INSUFFICIENT_FUNDS, NONCE_EXPIRED, REPLACEMENT_UNDERPRICED, or another JSON-RPC error answered to that method. "Already known" is a success. An answer that says nothing about the transaction (an internal error, a limit, a timeout) and every other failure mean it may have landed. `src/submission/broadcastAnswer.ts` lists the shapes. Passthrough (the older path) uses the same rule.
  - What changes, the settle: an unanswered send carries its signed bytes to the settle, which sends the same bytes again at each check while the nonce is pending, until they land or a replacement takes their place. It never signs or records a hash for that, and no answer to a re-send releases the lock. A send the node answered makes exactly today's calls.
  - Not re-sent: while an anti-rug op waits for the nonce or the exit was upgraded, and never again once the nonce was lent, since our public bytes would compete with an anti-rug exit.
  - Correction (2026-12-20, D-61): these limits are not the operator's words. The operator's answer covers only "the bot keeps re-sending the same signed transaction until it lands or is replaced". "Nothing is re-sent once the nonce was lent" was the orchestrator's addition. It is stricter than the answer, and it is kept for now because of AUD-TX-075. What it leaves open is AUD-TX-076.
  - The waiting case cannot leave the nonce stuck, because the anti-rug ceiling is at least 1.125 x the routine one.
  - Alerts: the stuck alerts say the transaction is being sent again instead of "recovers by itself" while it may have reached no node. No new alert.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-93 with `Fixes: AUD-TX-072` and `Fixes: AUD-TX-073` (the reversed rule holds the lock more often, so it ships with the re-send), then the closure records.
  - Reversibility: reversible.

- **D-59 (OD-94; operator, 2026-12-20, the re-review of the code review fixes):** Card OD-94 is AUD-TX-074 (S3, capital none), two faults of the undecided takeover (D-52): three empty scans end it as `nonce-consumed` without the takeover alert, before the deadline, and the count of those scans is kept through a reorg; and the alert can say the taker's transaction "could not be read for 60 s" after one failed read. Same question and answer as D-58 ("Finish it properly (Recommended)"), so OD-94 takes option `fix-now`.
  - What changes: empty scans are not counted while a takeover is undecided (the deadline still bounds the wait), the count starts again after a reorg, and the alert tells the time since the read first failed. Outcome and timing of the alert do not change.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-94 with `Fixes: AUD-TX-074`, then the closure record.
  - Reversibility: reversible.

- **D-60 (OD-95; operator, 2026-12-20, the re-review of the code review fixes):** Card OD-95 is AUD-DB-051 (S4, capital none): a whitespace-only `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID` counts as set in the alert sender and the preflight (the open item D-57 left in `deferred-items.md`). Same question and answer as D-58 ("Finish it properly (Recommended)"), so OD-95 takes option `fix-now`.
  - What changes: both read blank as unset (D-19), with the existing missing messages. No value is logged.
  - Commits: a failing test, then one `behavior(27-findings)` commit citing OD-95 with `Fixes: AUD-DB-051`, then the closure record.
  - Reversibility: reversible.

- **D-61 (OD-96, OD-97; operator, 2026-12-20, two open items of the re-review):** Card OD-96 is AUD-TX-075 (S2, capital LOSS): an anti-rug taker can send a second bundle on a lent nonce that the lender never hears of. Card OD-97 is AUD-TX-076 (S3, capital STRAND): an unanswered send that never reached a node is not sent again after its nonce was lent, so the wallet lock can stay held. Both were found by reading and have no test yet. The orchestrator asked where they go. Operator's answer, 2026-12-20, verbatim: "Phase 29 (Recommended)"; the label and the wording were the orchestrator's, not the operator's. So OD-96 and OD-97 take option `later-phase`.
  - Both are marked **fix before any live start**. The bot is off.
  - Order: AUD-TX-075 first. The fix of AUD-TX-076 relies on `takerCanStillLand`, which is only right once every bundle of a taker is recorded with the lender.
  - What changes now: the register and these documents only. No code or test changes, and the rule "nothing is re-sent once the nonce was lent" stays in the code. AUD-TX-075 is older than Phase 27 (`src/exitEngine.ts` at `73deafb9`, around line 3153).
  - D-58 is corrected above: that rule was the orchestrator's addition, not the operator's ruling. Card OD-93 carries D-58's text and was written again from it with `set-ruling.ts`.
  - Reversibility: reversible.

- **D-62 (OD-89, OD-91, OD-93; operator, 2026-12-20, the third review of the broadcast work):** Cards OD-89 (AUD-TX-070), OD-91 (AUD-TX-071) and OD-93 (AUD-TX-072 and AUD-TX-073) were ruled `fix-now` (D-53, D-56, D-58) and fixed by `909ebf2d`, `cd3a2ceb` and `1a3158f2`. Three reviews of that broadcast work each found more; the third found 1 blocker, 3 warnings and 4 info items (27-REVIEW-FIX.md and `deferred-items.md`, "Third review of the broadcast work"). The orchestrator asked one question on 2026-12-20. Operator's answer, verbatim: "Undo it, Phase 29 does it (Recommended)". The label and the wording were the orchestrator's, not the operator's; the option's description said: "Sends and approvals go back to exactly how they were before today: a timeout releases the lock, which can cost gas and a false 'failed exit'; no double buy or sale was found. ... Phase 29 gets all the findings, next to the two lock bugs, marked 'fix before any live start'." So OD-89, OD-91 and OD-93 take option `later-phase`.
  - What changes: the three commits are undone in `src/` and nothing else. `broadcastSigned.ts`, `broadcastAnswer.ts` and `txSettle.steps.resend.ts` are deleted; the fallback sells, the deliberate public buy, passthrough, the five approvals and the settle act as at `fe9ef95b` again (`settleTakeover.ts` as at `36e91c9c`). Everything else since `fe9ef95b` stays: CR-01, WR-01, WR-02 (`36e91c9c`), AUD-TX-074 (`cf0ab623`), the blank settings, the script and the comment moves.
  - Behavior today again: a public send or approval whose broadcast times out or fails in transport releases the wallet lock while it may still land, and the exit can be counted as failed; passthrough keeps its AUD-TX-039 rule, which takes some unproven answers for a refusal; an unanswered passthrough send is never sent again. No double buy or sale was found.
  - Register: AUD-TX-070 to AUD-TX-073 go back from fixed to confirmed, owner Phase 29, **fix before any live start**, next to AUD-TX-075 and AUD-TX-076. Each keeps a knownBug proof of today's behavior in its own triage file (D-43 convention). Their history (`Fixes:` lines, closure commits) is not rewritten; this record is the correction.
  - Phase 29 gets every finding of the three reviews as design input, with the fix directions in `deferred-items.md`. AUD-TX-076 stays registered as it is: the re-send it is about is gone with the undo, so its case is part of AUD-TX-073 until Phase 29 decides the re-send again, and D-61's "the rule stays in the code" no longer holds. The order of D-61 holds: AUD-TX-075 first.
  - Open for Phase 29 in code that stays (third review INFO 2 and INFO 3): `emptyScans` is reset on any nonce read that lags (`cf0ab623`), and a blank `TELEGRAM_API_ID` still counts as set in `src/ops/preflight/checks/crossEnv.ts:55`.
  - Commits: one `behavior(27-findings)` commit undoes the code, citing OD-89, OD-91 and OD-93; one `test(27-findings)` commit for the proofs; then the register and these documents.
  - Reversibility: reversible.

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
  - AC-21 / AC-22: D-15 adds the logger to the init set and names the inert logger root and its `child()` calls as an import-time exception. D-21 names `bindAntiRugArm` as one too.
  - R9 / AC-33: D-18 adds the WebSocket health check as a fourth guarded loop.
  - AC-42: D-17 exempts the named shutdown backstop timer from "disposed before the database closes".
  - AC-44: D-19 defines the snipe rule against the public buy leg. D-23 defines the signer set.
  - AC-47: D-14 (AC-47 files) allows the one init line in an invariant file, in its own test-harness commit.
- ROADMAP Operator Decision Index: the OD-12 row is ruled "decompose" (SPEC). The OD-63 card is recorded decided (option `typed-schema`; implementation per D-05 to D-07).
- `package.json`: `zod` 4.6.7, exact, in `dependencies` (D-07).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase scope and locked requirements
- `.planning/phases/27-domain-restructure-runtime-seams/27-SPEC.md`: locked requirements, MUST read before planning. Its Background was measured on `main` at 7ef48257.
- `.planning/ROADMAP.md` §Phase 27: goal, success criteria, wave guidance, conventions (D-NONCE-AUTHORITY-ALL, D-ROLLBACK, D-STOP-THE-LINE, D-ENV-EXAMPLE), operator decisions (OD-12, the poll-overlap card).
- `.planning/ROADMAP.md` §Operator Decision Index: the OD-12 row to update (ruled: decompose).
- `.planning/REQUIREMENTS.md`: STRUCT-01 to STRUCT-06, QUAL-04, QUAL-05.

### Architecture research (the placement and matrix starting point)
- `.planning/research/ARCHITECTURE.md` §2.3 (target structure and rationale), §3 (file-by-file move/split map, which predates the Phase 24 modules), §4.1 (allowed-dependency matrix and the R-SIGN, R-PRIVATE-SNIPE, R-API-LEAF, R-NO-CYCLES and R-ENV rules), §4.2 (tooling sketch for dependency-cruiser and the size rules), §5 Patterns 1–5, §6.2 (timer registry), §6.3 (shutdown ordering), §6.4 (nonce lock), §6.5 (exit mutex), §6.8 (boot and resume ordering), §9 (anti-patterns: no shims, no fixing while moving).

### Decision cards
- `.planning/audit/decisions/OD-63.json`: the env contract card (option `typed-schema`), to be recorded decided. D-05 to D-07 are the implementation.
- OD-12 and the poll-overlap card (ROADMAP candidate #21) have no card file yet. The SPEC scope records both as decided in `.planning/audit/decisions/`.
- D-13 finding cards go in `.planning/audit/decisions/`.

### Prior decisions and precedent
- `.planning/phases/26-toolchain-esm/26-CONTEXT.md`: D-01/D-02 (process), D-07 (the start command is Node 26's `node.exe` by full path; this phase changes the file to `src/app/main.ts`), D-11 (the mid-phase bug rule D-13 carries), D-18 (exact-version approval precedent for D-07).
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-CONTEXT.md`: D-03 (`LOG_LEVEL` keeps today's behavior), D-09 (one `.dependency-cruiser.cjs` behind `check:cycles`, `tsPreCompilationDeps: true`, dynamic imports count), D-11 (env-free scripts stay env-free).
- `.planning/phases/24-capital-safety-fixes/24-CONTEXT.md`: D-33 (OD-38, the skip-while-in-flight rule the poll-overlap ruling extends), D-52 (AUD-BUY-038 boot ordering), D-120 (process cuts).

### Code the decisions touch
- `src/utils/nonceAuthority.ts:913` `withNonceLock`, `:156` `NonceLockTicket` (D-03 token).
- `src/utils/exitManager.ts:69` `tryAcquireSellLock`, `:77` `sellLockHolder`, `:89` `releaseSellLock`, `SellLockRelease` hand-off (D-03 token).
- `src/exitEngine.ts:3424` `fullSellLocked` (722 lines; closures such as `nonClosing` capture its locals), `:3298` and `:3377` its two callers.
- `src/utils/db.ts:39` the module-level open, 38 exports (D-08). `src/utils/dbPath.ts:32` `resolveDbPath` with its Vitest branch (D-09).
- `src/utils/envNumber.ts`: `EnvNumberSpec`, `ChainEnvNumberSpec`, `EnvRuleKey`, `ENV_NUMBER_SPECS`, `CHAIN_ENV_NUMBER_SPECS`, `ENV_RULE_KEYS`, `CROSS_KEY_RULES`, `EnvNumberError`, `EnvRuleError`, `isSecretSettingName` (D-05, D-06).
- `src/env/loadEnv.ts`, `src/env/loadLegacyLogOrder.ts`, `src/config.ts:533-557` (presence-only list, `ETH_RPC_URL || ALCHEMY_URL!`).
- `.dependency-cruiser.cjs` (one `no-circular` rule today).
- `scripts/check-signing-census.ts` (type-aware scan pattern for D-12) and the other `scripts/check-*.ts` gates.
- `test/unit/codeQuality.test.ts`, `test/unit/ethersV5PatternsAbsent.test.ts` (whole-`src/` scan precedent, D-12).
- `test/unit/envExampleSpecs.test.ts`, `test/unit/envExampleReadSync.test.ts` (`.env.example` sync, D-05).
- `vitest.config.ts` (per-project `setupFiles`), `test/rails/setup.cjs`, `test/realpath/harness/setup.ts` (D-09).
- `test/unit/mainEntry.test.ts` (NAC-6), `test/realpath/ordering/boot.test.ts` (AUD-BUY-038 pins, AC-47).
- `.github/workflows/test.yml` (CI steps; `test:unit` is blocking).

### External sources behind decisions
- zod 4.6.7 error customization, https://github.com/colinhacks/zod/blob/v4.6.7/packages/docs/content/error-customization.mdx: per-schema `error` functions and `reportInput` default off (D-05, D-06).
- `npm view zod` (2026-12-15): 4.6.7 latest, published 2026-10-12, no runtime dependencies (D-07).

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/utils/envNumber.ts`: the typed spec data and D-19 parsers. The data carries into the zod schema (D-05), and the error classes' wording is reproduced by zod `error` functions (D-06).
- `NonceLockTicket` (`nonceAuthority.ts:156`): an existing typed object passed through lock options, a model for the D-03 token.
- `scripts/check-signing-census.ts`: a type-aware whole-tree scan with a non-empty guard and a floor. It's the model for D-12's AST tests and for the pure-move and split checks.
- `scripts/check-vi-mock-paths.ts` (`check:vi-mock`): resolves every `vi.mock` specifier, the per-commit gate for move commits.
- `test/unit/codeQuality.test.ts`: whole-`src/` scan inside the unit project (D-12 precedent).
- `registerSingleton` (`src/guards/singleton.ts`): the only allowed import-time action (AC-21).

### Established Patterns
- Behavior-neutral commits are proved by equal recordings plus `check:commits`. Only a `behavior:` commit citing a real ID may change a recording (D-13 extends the allowed IDs).
- State modules own state and export accessors plus `_resetForTesting` (ARCHITECTURE.md Pattern 2). 14 `_…ForTesting` seams exist in 8 `src/` files today.
- Safety-critical edges are static imports, never callbacks registered at startup (Pattern 3). Partial compositions such as `scripts/deliberate-buy.ts` must still get every guard.
- Operator-run steps get one-line commands. Agents never read `data/` or the real `.env`. Node 26.15.0 is run by absolute path.

### Integration Points
- `src/main.ts` takes the single-instance lock, then loads `src/bot.ts`. `app/main.ts` replaces both (AC-19, NAC-6).
- 556 `vi.mock`/`vi.doMock` calls name a `src/` path, and 149 test and script files import `src/` by path. Every move updates them in the same commit (AC-7).
- 211 test files import `db`, `riskManager`, `exitEngine` or `bot` (D-09's shared setup serves them).
- CI already runs `test:unit`, `test:integration`, `test:realpath`, `check:recordings-compared`, `check:vi-mock`, `check:realpath-mocks`, `check:census`, `check:commits`, `typecheck` and `check:smoke`. Phase 27 adds only the file-size, function-size and dependency-cruiser steps.

</code_context>

<specifics>
## Specific Ideas

- Lock safety must be structural, not a comment or a convention: a helper that can be called without its caller's lock should fail to compile and fail dependency-cruiser (D-03).
- A refusal keeps today's words, so the recordings keep proving that only the intended OD-63 changes happened (D-06).
- Nothing moves twice: the operator approves where every file goes before the first move (D-10).
- Bugs keep getting fixed in this milestone without blurring the restructure's neutrality proof, and one fork run covers the final code (D-13).

</specifics>

<deferred>
## Deferred Ideas

None. The discussion stayed within phase scope.

</deferred>

---

*Phase: 27-domain-restructure-runtime-seams*
*Context gathered: 2026-12-15*
