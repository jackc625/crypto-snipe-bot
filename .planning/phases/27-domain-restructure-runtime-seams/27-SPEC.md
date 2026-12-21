# Phase 27: Domain Restructure & Runtime Seams — Specification

**Created:** 2026-12-15
**Ambiguity score:** 0.12 (gate: ≤ 0.20; 0.37 before the interview, 0.28 / 0.22 / 0.17 / 0.13 after rounds 1–4, 0.12 after the edge and must-NOT probes)
**Requirements:** 14 locked

## Goal

At the end of Phase 27:
- `src/` holds only the 13 domain folders. `src/utils/`, `src/env/`, `src/guards/`, `src/bot.ts` and `src/main.ts` are gone, and `node src/app/main.ts` is the start command.
- No `src/` file has more than 400 code lines and no `src/` function more than 120, and both limits block CI with no exemptions. The money-path functions are broken up under OD-12 (ruled: decompose).
- dependency-cruiser blocks CI on the approved direction matrix, cycles, signing outside the signer modules, snipe paths reaching public submission, and imports of `api/` from outside `app/`.
- Importing any module except `app/main.ts` has no side effects. One config module, built on one typed schema (OD-63, ruled: typed-schema), is the only reader of `process.env` in `src/` and the only source of bot settings for scripts.
- No poll loop can overlap itself, and a disposables registry owns every timer, so shutdown leaves zero live timers.
- Trading behavior is unchanged except for the `behavior:` commits this spec names: OD-63, the poll-overlap ruling and AUD-API-012. An operator fork run passes on the final layout.

## Background

Measured on `main` at 7ef48257 (2026-12-15), after Phase 26 merged. "Code lines" here and below means lines that hold code; comment-only and blank lines are not counted (ESLint `max-lines` with `skipComments` and `skipBlankLines`).

- **Layout.** 92 `.ts` files. There are top-level files (`bot.ts`, `main.ts`, `exitEngine.ts`, `chainRegistry.ts`, `preflight.ts`, `config.ts`, `riskManager.ts`, `alphaDrop.ts`, `telegramListener.ts`, `chainStop.ts`, `newTokenAlert.ts`, `twoStageShutdown.ts`) and the folders `anti-rug/`, `api/`, `env/`, `guards/` and `utils/` (with `honeypot/`, `mevStrategies/` and `safetyProviders/`).
- **File sizes have grown since the roadmap baseline.** 16 files exceed 400 code lines:
  - `bot.ts` 4,697 (7,014 raw; the 2026-11-06 baseline said 2,361)
  - `exitEngine.ts` 4,534 and `anti-rug/detector.ts` 2,244
  - `utils/mevStrategies/reconciliation.ts` 1,152, `utils/db.ts` 1,051, `utils/envNumber.ts` 932, `utils/txSettle.ts` 771, `utils/provider.ts` 741
  - `chainRegistry.ts` 692, `preflight.ts` 644, `utils/nonceAuthority.ts` 636, `utils/dbSchema.ts` 512, `config.ts` 493
  - `utils/mevStrategies/bloxroute.ts` 458, `utils/mevStrategies/flashbots.ts` 438 and `utils/honeypot/bytecodeScan.ts` 413

  STRUCT-02 names only the first five of these.
- **Function sizes.** 39 functions exceed 100 code lines and 29 exceed 120. Six functions are each over 400 on their own:
  - `fullSellLocked` 722
  - `settleUnderLock` 619
  - `submitWithReconciliation` 469
  - `deliberateBuyBody` 431
  - `executePartialSell` 417
  - `migrateSchemaSteps` 417

  Moving whole functions into new files cannot bring those files under 400. The 400-line rule only holds once these functions are broken up, which is why it can't block CI at the end of the move/split waves as the roadmap's wave sketch suggests. Most functions over 120 are on the money path; it is wider than OD-12's three named functions and includes the settlement, reconciliation, MEV-strategy, partial-sell, public-fallback and private-approval code.
- **Dependency checks.** `.dependency-cruiser.cjs` has one rule (`no-circular`). `npm run check:cycles` reports 0 violations (131 modules, 453 dependencies). The research matrix (`.planning/research/ARCHITECTURE.md` §4.1) predates the modules Phase 24 added: `txSettle`, the `nonceAuthority` rework, `exitBudget`, `privateApproval`, `walletNonceScan` and others.
- **Import-time effects.** Today these happen at import:
  - `utils/db.ts` opens the database (line 39) and prepares statements; `riskManager.ts` and `db.ts` prepare 74 statements between them.
  - `exitEngine.ts` builds `exitConfig` (line 257).
  - `api/middleware/auth.ts` starts the session-cleanup interval.
  - `api/routes/health.ts` reads `package.json` through `import.meta.dirname` (AUD-API-011, S4, confirmed).
  - `.env` is loaded by `env/loadLegacyLogOrder.ts`, imported first by `main.ts`.

  `src/main.ts` takes the single-instance lock before it loads `bot.ts`; `test/unit/mainEntry.test.ts` enforces that nothing stateful loads first. Six `registerSingleton` calls guard module identity.
- **Environment reads.** 23 `src/` files read `process.env`, including `chainRegistry.ts` 16, `envNumber.ts` 12, `preflight.ts` 10 and `env/loadEnv.ts` 9. 25 scripts read it too, including bot settings: `DB_PATH`, `ETH_RPC_URL`, `ALCHEMY_URL`, `PRIVATE_KEY`, `ENABLED_CHAINS`, `DASHBOARD_*` and `TELEGRAM_*`.
  - `config.ts` lists `ALCHEMY_URL` as required while `ETH_RPC_URL` is the documented key. `ETH_RPC_URL` wins when both are set (`config.ts:547`, `chainRegistry.ts:879`).
  - `envNumber.ts` treats unset, `''` and whitespace as "use the default" (D-19) and refuses malformed values.
  - 136 env recordings (`test/realpath/recordings/env/`) pin each key's result for unset/''/'0'/'abc'/valid.
  - OD-63 (env contract) was open, "needed by Phase 27"; its findings AUD-DB-011 and AUD-DB-016 are S3, confirmed.
- **Poll loops.** Phase 24 (D-33, OD-38) added in-flight guards to the exit poll (`pollTick`), the DEX HTTP poller and the anti-rug HTTP poller. The dry-run outcomes run already skips while running. Three async intervals have no guard:
  - the MEV health check (every 5 min)
  - the mid-run wallet check (it can set the pause state and send alerts)
  - the dashboard broadcast (every 5 s; AUD-API-012, S3, confirmed, which also names its unbounded per-position quotes)
- **Timers.** Timers are created directly with `setTimeout`/`setInterval` in 18 files. Shutdown clears some of them; others are masked by process exit.
- **Already fixed, carried as invariants.** AUD-BUY-038 (the boot waits for the exit-monitor resume before the anti-rug resume) was fixed in Phase 24 (plan 24-06, D-52), and `test/realpath/ordering/boot.test.ts` pins it. AUD-ANTIRUG-007 was closed in Phase 24 as a duplicate of the fixed AUD-ANTIRUG-035.
- **Tests and checks.**
  - 646 `vi.mock`/`vi.doMock` calls in `test/`, 556 of which name a `src/` path. 149 test and script files import `src/` by path.
  - 203 tracked files outside `.planning/` mention `src/main.ts` or `src/bot.ts`, most of them in comments and test names.
  - Gates that exist today: `check:vi-mock`, `check:census` (floor 17), `check:commits`, `check:recordings-compared`, `check:smoke`, `check:cycles` and `test:fork`.
  - The schema version is 18.

## Requirements

1. **Domain layout (STRUCT-01)**: `src/` is organized by the 13 domains, and nothing else sits in it.
   - Current: 12 top-level files plus `anti-rug/`, `api/`, `env/`, `guards/` and `utils/`.
   - Target: every `.ts` file is under exactly one of `infra`, `config`, `chain`, `safety`, `risk`, `submission`, `exit`, `anti-rug`, `execution`, `detection`, `ops`, `api` or `app`, and each folder holds real modules.
   - Acceptance: AC-1 to AC-4.

2. **Pure moves and verbatim splits (STRUCT-03)**: The restructure is made of move commits and split commits that change no behavior, each one checked mechanically.
   - Current: no pure-move check and no split check exist. The recordings and `check:commits` protect behavior.
   - Target: every move commit passes the pure-move check and every split commit passes the split check. Importers and `vi.mock` specifiers move in the same commit, no shim is left at an old path, and the recordings compare equal at every wave gate.
   - Acceptance: AC-5 to AC-10.

3. **400-line file limit (STRUCT-02)**: No `src/` file exceeds 400 code lines, and CI blocks on it.
   - Current: 16 files are over the limit and no check exists.
   - Target: zero files over the limit, no exemption list, and a blocking CI step.
   - Acceptance: AC-11, AC-12.

4. **120-line function limit (STRUCT-06)**: No `src/` function exceeds 120 code lines, and CI blocks on it.
   - Current: 29 functions are over the limit and no check exists.
   - Target: zero functions over the limit, no exemption list, and a blocking CI step from the end of the decomposition wave.
   - Acceptance: AC-13, AC-14.

5. **Money-path break-up under OD-12 (STRUCT-06; OD-12 ruled: decompose)**: Every function that moves money is broken up only after its behavior is pinned.
   - Current: OD-12 undecided; the six largest functions are money-path.
   - Target: the operator approves the money-path list and each function is pinned by real-path tests covering every branch. After the break-up, its order of effects, its awaits and its lock scopes are unchanged.
   - Acceptance: AC-15 to AC-18.

6. **`app/main.ts` is the only starter (STRUCT-04)**: The bot starts only from `src/app/main.ts`, and every operator-facing reference moves in the same plan.
   - Current: `src/main.ts` takes the lock and loads `src/bot.ts`.
   - Target: `node src/app/main.ts`, with no stub left at either old path.
   - Acceptance: AC-19, AC-20.

7. **Imports without side effects, explicit `init()` (STRUCT-04)**: Importing any module other than `app/main.ts` has no side effects beyond declarations.
   - Current: the database opens and statements are prepared at import, `exitConfig` is built at import, the session-cleanup timer starts at import, `health.ts` reads `package.json` at import, and `.env` loads at import.
   - Target: those happen only in explicit `init()` calls. Use before `init()` and a second `init()` both fail with a named error, and `registerSingleton` is the only action allowed at import.
   - Acceptance: AC-21 to AC-25.

8. **One typed config module (QUAL-04; OD-63 ruled: typed-schema)**: One config module, built on one typed schema, is the only reader of `process.env` in `src/` and the only source of bot settings for scripts.
   - Current: 23 `src/` files and 25 scripts read `process.env`; validation is a presence-only list that disagrees with the code.
   - Target: one schema gives every key its type, inclusive range, default and required-when rule. `ETH_RPC_URL` is required, with `ALCHEMY_URL` as an alias; the legacy `CONFIG` constants are removed; `.env.example` is checked against the schema. Read timing and precedence are unchanged.
   - Acceptance: AC-26 to AC-32.

9. **Poll loops cannot overlap (QUAL-05; poll-overlap ruling: the D-33 skip rule for every loop)**: Every async loop skips a tick while its previous tick is still running.
   - Current: the MEV health check, the mid-run wallet check and the dashboard broadcast have no guard.
   - Target: all three skip in-flight ticks, landed in `behavior:` commits citing the ruling.
   - Acceptance: AC-33 to AC-36.
   > Amended 2026-12-15 by 27-CONTEXT.md D-18: the WebSocket health check (`provider.ts:866`) is a fourth guarded loop, in a `behavior:` commit citing the poll-overlap card OD-80.

10. **Dashboard broadcast quotes bounded (AUD-API-012, fully closed)**: The broadcast reuses fresh exit-monitor prices and bounds every other quote.
    - Current: each cycle quotes every open position on the shared RPC with no timeout.
    - Target: a price no older than two exit-poll intervals is reused. Any other position is quoted within `RPC_TIMEOUT_MS`, and the message shape is unchanged.
    - Acceptance: AC-37 to AC-39.

11. **Disposables registry owns every timer (QUAL-05)**: Every timer in `src/` is created through the registry, and shutdown leaves none alive.
    - Current: bare `setTimeout`/`setInterval` in 18 files; shutdown clears only some of them.
    - Target: every timer goes through the registry. Shutdown drains in-flight work, then disposes every timer before the database closes.
    - Acceptance: AC-40 to AC-42.

12. **dependency-cruiser rules (STRUCT-05)**: dependency-cruiser enforces the architecture and the money-path rules in CI.
    - Current: one `no-circular` rule.
    - Target: the operator-approved direction matrix, no cycles, signing only in the approved signer set, no public-submission reach from snipe paths, `api/` as a leaf and nothing importing `app/main.ts`. All rules are at severity error, and CI blocks on them.
    - Acceptance: AC-43 to AC-46.

13. **Invariant tests unchanged**: The ordering, listener-count, singleton-identity and signing-census tests pass unchanged throughout the phase.
    - Current: these pass on `main`, including the AUD-BUY-038 boot pins added in Phase 24.
    - Target: they pass at every wave gate with the same assertions and expected values.
    - Acceptance: AC-47 to AC-49.

14. **Fork run on the final layout (D-FORK-REHEARSAL)**: One operator fork run passes after all break-ups.
    - Current: the last fork run was Phase 26's (26-16).
    - Target: one operator `npm run test:fork` run (buy→monitor→sell and an anti-rug escape) passes on the phase's final code commit.
    - Acceptance: AC-50, AC-51.

## Boundaries

**In scope:**
- Moving and splitting every `src/` file into the 13 domains. That includes `src/env/` (into `config/`), `src/guards/` and the top-level files, and updating every importer, `vi.mock` specifier and child-process path in `test/` and `scripts/`.
- Building the pure-move and split checks the restructure commits are judged by.
- Bringing all 16 oversized files under 400 code lines, not only the five STRUCT-02 names.
- Breaking up all 29 functions over 120 code lines: the money-path ones under OD-12's proof, the others as ordinary behavior-neutral refactors.
- The file-size, function-size and dependency-cruiser checks as blocking CI steps.
- Explicit `init()` for the database, `.env`, statements, the exit config, the session-cleanup timer and the `package.json` read. AUD-API-011 is recorded fixed.
- The typed config schema and module under OD-63, including scripts reading bot settings through it. AUD-DB-011 and AUD-DB-016 are recorded fixed.
- In-flight guards on the three unguarded loops and the AUD-API-012 broadcast fix (recorded fixed).
- The disposables registry and the zero-timers-after-shutdown test.
- Recording OD-12 (decompose), OD-63 (typed-schema) and the poll-overlap ruling as decided in `.planning/audit/decisions/`, with this SPEC as the ruling reference, so `behavior:` commits can cite them.
- Two operator checkpoints, one for the money-path list (with unreachable branches) and one for the dependency matrix, plus one operator fork run at the end.
- Start-command updates (the `start` npm script, `scripts/deliberate-buy.ts`, the Ctrl+C proof entry, CI, `docs/` start and stop instructions, STATE.md) in the plan that moves the entry point.

**Out of scope:**
- `strictTypeChecked` lint burn-down, promise fixes and typed bindings: Phase 28. Phase 27 doesn't make ESLint as a whole blocking; only the two size checks block.
- Rewriting mechanism-mock tests, the mock ban, property tests and coverage floors: Phase 28. Phase 27 measures branch coverage only once per money-path function, for OD-12.
- Other S2–S4 findings, the relay client, the dashboard upgrade and the scripts audit: Phase 29. `dashboard/` is not touched, and its message contract is frozen.
- `LOG_LEVEL` honored from `.env` (OD-10): Phase 29. The config module keeps today's `LOG_LEVEL` behavior.
- Editing file:line references inside comments. Old-path citations in comments stay as history; Phase 31 moves rationale into docs and ADRs.
- Re-running the operator Ctrl+C proof. Signal delivery doesn't depend on the file layout, and R11's zero-timer test covers shutdown's own work.
- Re-fixing AUD-BUY-038 or AUD-ANTIRUG-007, both fixed in Phase 24. Phase 27 only keeps their tests unchanged.
- Changing any env key's default or range, any trading threshold, or the database schema (stays at version 18).
- Hardhat, contracts and the checker redeploy: Phase 30. CI gates beyond the three named here, and the docs rewrite: Phase 31.

## Constraints

- **Conventions** (cite them in every plan where they apply):
  - **D-NONCE-AUTHORITY-ALL**: `nonceAuthority` module identity is preserved, the signer rule makes it structural, and broken-up money-path functions keep every signing call in the same `withNonceLock` scope.
  - **D-ROLLBACK**: no shims, no `bot.ts` stub, no fallback to import-time init.
  - **D-STOP-THE-LINE**: a capital bug exposed by a move, split or break-up is never fixed in that commit; it is re-surfaced to the operator.
  - **D-ENV-EXAMPLE [USER-BINDING]**: the schema is the source of truth for `.env.example`.
  - **D-FORK-REHEARSAL**: the fork run proves wiring, not inclusion.
  - **D-TEST-BOTH**, **D-ALERTS**.
- **Behavior.** Trading behavior is unchanged. The only allowed `behavior:` commits cite OD-63, the poll-overlap ruling or AUD-API-012, and any other recording change stops the line.
  > Amended 2026-12-15 by 27-CONTEXT.md D-13: operator-ruled `behavior(27-findings)` commits, each citing its card, are also allowed (the poll-overlap ruling is card OD-80, D-26).
  > Amended 2026-12-16 by 27-CONTEXT.md D-28: one 27-13 commit that changes only the start-command text to `src/app/main.ts` (the three BOT STOPPED alerts, the deliberate-buy usage line and `scripts/deliberate-buy.ts`'s usage text, plus the four tests' expected text), citing OD-79, is also allowed. No recording holds that text.
- **Bot stays off.** The bot never starts on the real `.env` or `data/bot.db`. Verification uses the test suites, `npm run check:smoke` and `npm run preflight` (read-only). Node 26.15.0 is run by absolute path, never `nvm use`.
- **Order forced by the measurements.** The 400-line check can block CI only after the six functions over 400 lines are broken up. The function-size check blocks from the end of the decomposition wave, the file-size check by phase end, and dependency-cruiser once the operator has approved the matrix.
- **Test-run economy** (operator rulings 2026-11-16 to 2026-12-14):
  - Per commit: the pure-move or split check, `npm run typecheck`, `npm run check:vi-mock`, and the changed code's own tests.
  - Per wave gate: one full run with recordings compared, plus `check:commits`, `check:smoke` and `check:census`.
  - No deliberate-break or mutation checks. A one-time demonstration (a rule failing on a fixture, a coverage measurement) is a command whose output goes in the plan SUMMARY, not a permanent test.
- **Gate agents.** Each gate step (plan check, code review, verifier) is the workflow's single agent unless the operator approves a split after being told the tokens and minutes.

## Acceptance Criteria

**R1: Domain layout**
- [ ] AC-1: Every `.ts` file under `src/` is in exactly one of `src/{infra,config,chain,safety,risk,submission,exit,anti-rug,execution,detection,ops,api,app}/`. No file sits directly in `src/`, and `src/utils/`, `src/env/` and `src/guards/` don't exist.
- [ ] AC-2: Each of the 13 folders holds at least one module that is not only re-exports, and no other top-level folder exists under `src/`.
- [ ] AC-3: No function body exists twice under `src/`. A helper used by two domains (e.g. `computePublicMinOut`) is one function in one module, in the lowest domain both may import.
- [ ] AC-4: Every move and split commit passed `npm run typecheck` and `npm run check:vi-mock` when it was made.

**R2: Moves and splits**
- [ ] AC-5: Each move commit passes the pure-move check: it only renames files and changes import and `vi.mock` specifiers and path strings that name a moved file.
- [ ] AC-6: Each split commit passes the split check. Over the files it changes, the multiset of non-import statement hashes is unchanged (counts compared, so dropping one of two identical statements fails), and so is the multiset of comment texts.
- [ ] AC-7: Every importer and `vi.mock` specifier of a moved or split module is updated in the same commit, and no file at an old path re-exports from the new path.
- [ ] AC-8: A source file emptied by a split is deleted in the same commit.
- [ ] AC-9: At every wave gate, every real-path recording compares equal after a full realpath run (`npm run check:recordings-compared` passes), and `npm run check:commits` and `npm run check:smoke` pass.
- [ ] AC-10: Every recording change in the phase is in a `behavior:` commit citing OD-63, the poll-overlap ruling or AUD-API-012.
  > Amended 2026-12-15 by 27-CONTEXT.md D-13: operator-ruled `behavior(27-findings)` commits, each citing its card, are also allowed, and none is ever inside a move, split or break-up commit.

**R3: 400-line file limit**
- [ ] AC-11: No `src/**/*.ts` file has more than 400 code lines, and no exemption exists. A line counts when it holds any code token: a code line with a trailing comment counts, as do lines inside a multi-line string or template. Comment-only and blank lines don't count. 400 passes and 401 fails.
- [ ] AC-12: CI runs the file-size check over `src/` as a blocking step (no `continue-on-error`).

**R4: 120-line function limit**
- [ ] AC-13: No function in `src/` has more than 120 code lines (same counting), and no exemption exists. A function's count includes the functions nested in it, and the limit applies to declarations, methods, arrow functions, function expressions, accessors and constructors. 120 passes and 121 fails.
- [ ] AC-14: CI runs the function-size check over `src/` as a blocking step from the end of the decomposition wave.

**R5: Money-path break-up (OD-12)**
- [ ] AC-15: Before the first money-path break-up, the operator approves one list. It holds every function over 120 code lines that signs, submits, settles, or decides a buy, sell or approval, or runs inside `withNonceLock` or the sell lock (a function on both a money path and a non-money path counts as money-path). For each, it names any branch the real-path harness can't reach, with the reason.
- [ ] AC-16: For each listed function, before its break-up, real-path tests (existing recordings cited, new tests only for gaps) cover every branch not on the approved unreachable list. This is measured once with the coverage tool and recorded in the plan SUMMARY, and the same tests pass unchanged after the break-up.
- [ ] AC-17: After each break-up, each recording's order of RPC requests, database writes and alerts is unchanged (checked by AC-9 at the wave gate).
- [ ] AC-18: A break-up adds or removes no `await` on a money path, apart from awaiting the extracted helper itself, and keeps every signing call inside the same `withNonceLock` scope. The phase code review checks every money-path break-up for both.

**R6: Entry point**
- [ ] AC-19: `src/app/main.ts` is the only module whose import starts anything. `src/bot.ts` and `src/main.ts` don't exist, and no stub replaces them.
- [ ] AC-20: In the plan that moves the entry point, all of these name `src/app/main.ts`, and none names `src/main.ts` or `src/bot.ts` as a file to run or import:
  - the `start` npm script
  - `scripts/deliberate-buy.ts`
  - the Ctrl+C proof entry
  - every CI step
  - every import and `vi.mock` specifier
  - every child-process launch argument
  - the start and stop instructions in `docs/`
  - STATE.md's start and stop notes

  Comments citing old paths as history are not edited.
  > Amended 2026-12-16 by 27-CONTEXT.md D-28: the three BOT STOPPED alerts, the deliberate-buy usage line and the usage text in `scripts/deliberate-buy.ts` also name `src/app/main.ts`. They change in one 27-13 commit that changes only that text (plus the expected text in the four tests that assert it), citing OD-79.

**R7: Imports without side effects**
- [ ] AC-21: An import-side-effect test imports every `src/` module except `app/main.ts`, in a fresh Node process with an empty environment. It observes no file opened or created (database included), no timer, no socket or HTTP connection, no change to `process.env`, no process event listener and no log line. `registerSingleton` is the only import-time action.
  > Amended 2026-12-15 by 27-CONTEXT.md D-15: the inert logger root created at import (output not yet connected) and its module-load `child()` calls are a named import-time exception beside `registerSingleton`.
  > Amended 2026-12-15 by 27-CONTEXT.md D-21: the load-time `bindAntiRugArm` binding (no I/O) is a named import-time exception beside `registerSingleton`.
  > Amended 2026-12-16 by 27-CONTEXT.md D-32: the load-time `bindExitMonitorArm` binding registered by `src/exit/monitor.ts` (no I/O; 27-PLACEMENT.md E5) is a named import-time exception beside `registerSingleton`.
  > Amended 2026-12-16 by 27-CONTEXT.md D-27: the other import-time actions named in the approved 27-PLACEMENT.md section 7 are also named exceptions: the detector's `evaluateRugSignalsShim = evaluateRugSignals` initializer (E4), `const exitWorker = new ExitWorker()` (E6) and `src/app/nodeFloor.ts`'s Node-version check (E7).
- [ ] AC-22: Opening and migrating the database, loading `.env`, preparing statements, building the exit config, starting the session-cleanup timer and reading `package.json` happen only in explicit `init()` calls. The `package.json` read uses the repo-root resolver, and AUD-API-011 is recorded fixed.
  > Amended 2026-12-15 by 27-CONTEXT.md D-15: `initLogger()` joins the init set; it sets the level and connects the logger's output.
- [ ] AC-23: Code that needs `init()` and runs before it throws a named error. It never opens a default database path or loads `.env` by itself.
- [ ] AC-24: A second `init()` in one process throws a named error.
- [ ] AC-25: Every script that uses bot modules calls `init()` explicitly, and `npm run preflight` stays read-only: a probe copy, never a migration.

**R8: Typed config module (OD-63)**
- [ ] AC-26: In `src/`, `process.env` appears only under `src/config/`, and no `process.env.X!` assertion exists anywhere outside it.
- [ ] AC-27: One typed schema lists every key the bot and scripts read as a bot setting, each with its type, range (inclusive at both ends), default and required-when rule.
  - Boot validation, the env list and the `.env.example` check come from the schema.
  - `.env.example` holds every schema key with its default and a one-line description.
  - A sync test fails when the schema and `.env.example` differ.
- [ ] AC-28: `ETH_RPC_URL` is required when eth is enabled, with `ALCHEMY_URL` as an alias. When both are set and differ, the bot and every script use `ETH_RPC_URL`, and `npm run preflight` prints a WARN naming both keys. The legacy `CONFIG` constants are gone. AUD-DB-011 and AUD-DB-016 are recorded fixed.
- [ ] AC-29: For every key, unset, `''` and whitespace-only mean "use the default" (D-19). A malformed value makes the bot or the script refuse with a message naming the key. A value at a range limit is accepted, and one step outside is refused.
- [ ] AC-30: Each key keeps today's read timing: a key read per call today returns the current `process.env` value on every call. Precedence is unchanged (shell value, then `.env`, then the default), and `.env` loads once per process.
- [ ] AC-31: No script reads a schema key from `process.env` directly. Only tooling variables that aren't in the schema (`CI`, `VITEST`, `CSB_RAIL_RUN_ID`, `ETH_FORK_RPC_URL`, `CAPTURE_ARCHIVE_RPC_URL`, `PATH` and the like) are read directly.
- [ ] AC-32: The env recordings (`test/realpath/recordings/env/`, 136 keys plus the baseline) compare equal, except in `behavior:` commits citing OD-63.

**R9: Poll loops**
- [ ] AC-33: The MEV health check, the mid-run wallet check and the dashboard broadcast skip a tick while their previous tick runs. The change lands in `behavior:` commits citing the poll-overlap ruling (MEV health, mid-run) and AUD-API-012 (broadcast).
  > Amended 2026-12-15 by 27-CONTEXT.md D-18: the WebSocket health check (`provider.ts:866`) is a fourth guarded loop, in a `behavior:` commit citing OD-80, and AC-34 and AC-35 apply to it.
- [ ] AC-34: Each in-flight flag is cleared in a `finally`, so a tick that throws or rejects doesn't stop later ticks.
- [ ] AC-35: A skipped tick is dropped, not queued and not caught up, and is logged at debug with an `op` field.
- [ ] AC-36: No `setInterval` with an async callback and no in-flight guard remains in `src/`. The phase SUMMARY lists every repeating loop with its guard.

**R10: Dashboard broadcast (AUD-API-012)**
- [ ] AC-37: For each position, the broadcast reuses the exit monitor's latest price if it was taken within the last two exit-poll intervals. Otherwise it quotes within `RPC_TIMEOUT_MS`. A quote that times out sends the position as a failed quote does today (`valueWei` null, `priceStale` true, `valueReason` `'quote-failed'`), and every other position is still sent.
- [ ] AC-38: The message shape and the order of positions are unchanged, and a reused price has the same type and units as a quote.
- [ ] AC-39: AUD-API-012 is recorded fixed.

**R11: Disposables registry**
- [ ] AC-40: Every `setTimeout` and `setInterval` in `src/` is created through the disposables registry, and a check fails on a bare call outside the registry module.
- [ ] AC-41: An automated test shows that after shutdown completes, `process.getActiveResourcesInfo()` lists no `Timeout` or `Immediate` the bot created.
- [ ] AC-42: Shutdown drains in-flight buys and sells first, then disposes the registry. A timer requested after disposal is not started and is logged, and every timer is disposed before the database closes.
  > Amended 2026-12-15 by 27-CONTEXT.md D-17: the named shutdown backstop timer (the force-exit timer in `twoStageShutdown.ts`) is exempt from "disposed before the database closes"; it stays unref'd and ends with the process.

**R12: dependency-cruiser**
- [ ] AC-43: The operator approves the dependency-direction matrix at one checkpoint before the rules go into CI. The matrix starts from ARCHITECTURE.md §4.1, places every module the restructure creates, and lists each difference from §4.1 with a reason.
  > Amended 2026-12-15 by 27-CONTEXT.md D-10: the single matrix checkpoint comes before the first move, and an unforeseen forbidden edge found later is brought to the operator.
- [ ] AC-44: `.dependency-cruiser.cjs` enforces these rules at severity error:
  - the approved matrix: a type-only import crosses a boundary only where the matrix says "types only", and a dynamic `import()` counts as an edge
  - no cycles
  - no module outside the approved signer set imports the signer modules or makes a signing call (the signing census's definition)
  - the snipe handlers cannot reach public-mempool submission
  - nothing outside `app/` imports `api/`
  - nothing imports `app/main.ts`
  > Amended 2026-12-15 by 27-CONTEXT.md D-19: "public-mempool submission" in the snipe rule means the public buy leg; the exit engine's public-fallback sell stays allowed.
  > Amended 2026-12-15 by 27-CONTEXT.md D-23: the approved signer set is the post-move homes of today's 15 lock-protected signing sites.
  > Amended 2026-12-16 by 27-CONTEXT.md D-36: a signing call that a Wave 4 break-up moves into its own function's fenced `<name>.steps.ts` or `<name>.steps.<part>.ts` helper keeps its place in the signer set under the same census row, as long as it stays `locked`.
- [ ] AC-45: Each rule is shown failing once on a violating fixture, with the output recorded in the plan SUMMARY, and the CI step fails when it checks zero modules.
- [ ] AC-46: CI runs dependency-cruiser as a blocking step.

**R13: Invariant tests**
- [ ] AC-47: At every wave gate these tests pass with the same assertions and expected values; only import and `vi.mock` specifiers and paths change, and only in move commits:
  - the boot, resume and arm ordering tests, including `test/realpath/ordering/boot.test.ts` with its AUD-BUY-038 pins
  - the same-block ordering test
  - the listener-count tests
  - the singleton-identity test
  > Amended 2026-12-15 by 27-CONTEXT.md D-14 ('AC-47 files'): an invariant test file may also carry D-14's one `await initForTest()` line after a re-import (and its one `import { initForTest } ...` line), in its own test-harness commit with no assertion or expected-value change; the commit checker accepts exactly that shape outside move commits, and the file stays on the invariant baseline.
- [ ] AC-48: None of these tests is skipped, marked todo or deleted, and their test count is equal at phase start and end.
- [ ] AC-49: `npm run check:census` finds at least 17 signing sites after every wave. The floor stays 17 and the unlocked list is unchanged.

**R14: Fork run**
- [ ] AC-50: One operator `npm run test:fork` run of buy→monitor→sell and an anti-rug escape passes on the phase's final code commit, after all break-ups, and its results are recorded in the phase summary. Any code change after it needs a new run.
- [ ] AC-51: A fork run that executes zero tests fails (the existing `run-fork-suite` guard).

**Prohibitions (negative criteria; see the Prohibitions table)**
- [ ] NAC-1: No test assertion or expected value is changed, skipped or deleted to make a move, split or break-up pass. In move and split commits, test files change only in import and `vi.mock` specifier lines.
- [ ] NAC-2: No capital bug is fixed inside a move, split or break-up commit or deferred silently; it is re-surfaced to the operator (D-STOP-THE-LINE).
- [ ] NAC-3: No decision-rationale comment is dropped: the split check compares comment texts (AC-6), and the review checks break-ups.
- [ ] NAC-4: No gate is met by an exemption, inline disable, `warn` severity, a path exception beyond the approved matrix, or by packing code onto fewer lines (`npm run format:check` passes).
- [ ] NAC-5: No helper extracted from a money-path function is exported or reachable without the sell lock or nonce lock its original caller held.
- [ ] NAC-6: `app/main.ts` doesn't open the database, start a timer, connect anywhere or load bot state before it holds the single-instance lock (the `mainEntry` test's guarantee carried to the new path).
- [ ] NAC-7: The typed schema changes no key's default or range. OD-63 `behavior:` commits change only which inputs are refused and the RPC alias rule, and the env recordings for unset and valid values stay equal.
- [ ] NAC-8: No refusal or WARN about a secret key (private keys, API keys, RPC URLs, Telegram credentials) prints its value; it names the key only.
- [ ] NAC-9: No hung tick can silence the wallet-floor check or the MEV health check for good. Every await in the guarded ticks is bounded (`RPC_TIMEOUT_MS` or the notifier timeout), shown by a test with an RPC that never answers.
- [ ] NAC-10: The database schema and its version (18) don't change, and no step migrates the live database.
- [ ] NAC-11: No step starts the bot on the real `.env` or the live `data/bot.db`.

## Edge Coverage

**Coverage:** 54/54 applicable edges resolved · 0 unresolved (50 from the edge-probe engine, plus 4 it missed: R5 concurrency, R7 idempotency, R8 boundary and R11 concurrency; 38 explicit, 16 dismissed)

| Category | Requirement | Status | Resolution / Reason |
|----------|-------------|--------|---------------------|
| adjacency | R1 | ✅ covered (explicit) | AC-3: one copy of a shared helper, in the lowest domain both may import |
| empty | R1 | ✅ covered (explicit) | AC-2: every domain folder holds a real module; no other folder |
| ordering | R1 | ⛔ dismissed | A layout is a set of paths; nothing is ordered |
| concurrency | R1 | ✅ covered (explicit) | AC-4: every move and split commit type-checks, so the tree works at any commit if the phase stops |
| adjacency | R2 | ✅ covered (explicit) | AC-6: multiset with counts; dropping one of two identical statements fails |
| empty | R2 | ✅ covered (explicit) | AC-8: a file emptied by a split is deleted in the same commit |
| ordering | R2 | ✅ covered (explicit) | AC-9: recordings and import smoke at every wave gate catch an import-order change the order-blind split check can't see |
| concurrency | R2 | ✅ covered (explicit) | AC-4, AC-7: type check and mock-path check at every move and split commit |
| boundary | R3 | ✅ covered (explicit) | AC-11: 400 passes, 401 fails; `src/**/*.ts` only |
| adjacency | R3 | ✅ covered (explicit) | AC-11: a line with any code token counts, including code with a trailing comment |
| empty | R3 | ⛔ dismissed | An empty file has 0 code lines and passes; empty source files are already refused by the pre-commit empty-file check |
| ordering | R3 | ⛔ dismissed | A per-file count; no order involved |
| precision | R3 | ⛔ dismissed | Whole-number line counts; no rounding |
| concurrency | R3 | ⛔ dismissed | A static check of one tree; no shared state |
| boundary | R4 | ✅ covered (explicit) | AC-13: 120 passes, 121 fails; nested functions count in their parent; every function form |
| precision | R4 | ⛔ dismissed | Whole-number line counts; no rounding |
| adjacency | R5 | ✅ covered (explicit) | AC-15: a function on both a money path and a non-money path counts as money-path |
| empty | R5 | ✅ covered (explicit) | AC-15: branches the harness can't reach are listed with a reason and approved |
| ordering | R5 | ✅ covered (explicit) | AC-17: the order of RPC requests, DB writes and alerts in the recordings is unchanged |
| concurrency | R5 | ✅ covered (explicit) | AC-18: no added or removed await; signing stays in the same `withNonceLock` scope (added: engine missed) |
| unclassified | R6 | ✅ covered (explicit) | AC-20: every runnable or importable reference moves to `src/app/main.ts`; history comments untouched; Ctrl+C proof not re-run (Out of scope, with reason) |
| concurrency | R7 | ✅ covered (explicit) | AC-23: use before `init()` throws a named error; it never opens a default DB or loads `.env` itself |
| idempotency | R7 | ✅ covered (explicit) | AC-24: a second `init()` throws a named error (added: engine missed) |
| adjacency | R8 | ✅ covered (explicit) | AC-28: `ETH_RPC_URL` wins over a different `ALCHEMY_URL`; preflight WARN names both |
| empty | R8 | ✅ covered (explicit) | AC-29: unset/''/whitespace mean the default (D-19); a malformed value refuses and names the key |
| ordering | R8 | ✅ covered (explicit) | AC-30: precedence shell → `.env` → default; `.env` loads once |
| boundary | R8 | ✅ covered (explicit) | AC-29, AC-32: ranges inclusive; env recordings equal except OD-63 commits (added: engine missed) |
| adjacency | R9 | ✅ covered (explicit) | AC-34: the in-flight flag is cleared in `finally` |
| empty | R9 | ⛔ dismissed | A tick with nothing to do returns at once and sets and clears the flag the same way |
| ordering | R9 | ✅ covered (explicit) | AC-35: a skipped tick is dropped, never queued or caught up; logged at debug with an `op` |
| boundary | R10 | ✅ covered (explicit) | AC-37: reuse within two exit-poll intervals; otherwise a quote within `RPC_TIMEOUT_MS` |
| adjacency | R10 | ✅ covered (explicit) | AC-37: a position without a fresh price gets a bounded quote; a timeout is sent as today's failed quote; the others are still sent |
| empty | R10 | ⛔ dismissed | Zero clients already returns early; zero positions sends an empty list, as today |
| ordering | R10 | ✅ covered (explicit) | AC-38: message shape and position order unchanged |
| precision | R10 | ✅ covered (explicit) | AC-38: a reused price has the same type and units as a quote |
| concurrency | R10 | ⛔ dismissed | JavaScript runs one statement at a time; the broadcast reads the last completed value, never a partial one |
| boundary | R11 | ✅ covered (explicit) | AC-41: no bot-created `Timeout`/`Immediate` in `process.getActiveResourcesInfo()` after shutdown |
| adjacency | R11 | ✅ covered (explicit) | AC-42: drain first, then dispose; a timer requested after disposal is not started and is logged |
| empty | R11 | ⛔ dismissed | A shutdown before anything armed disposes an empty registry; the zero count of AC-41 still applies |
| ordering | R11 | ✅ covered (explicit) | AC-42: timers disposed before the database closes |
| precision | R11 | ⛔ dismissed | Counts only; no rounding |
| concurrency | R11 | ✅ covered (explicit) | AC-40: every timer, short one-shot timeouts included, goes through the registry, so shutdown accounts for all of them (added: engine missed) |
| adjacency | R12 | ✅ covered (explicit) | AC-44: type-only edges only where marked "types only"; dynamic `import()` counts |
| empty | R12 | ✅ covered (explicit) | AC-45: each rule fails on a fixture; a run over zero modules fails |
| ordering | R12 | ⛔ dismissed | Rules are independent; evaluation order can't change a result |
| concurrency | R12 | ⛔ dismissed | Static analysis of one tree |
| boundary | R13 | ✅ covered (explicit) | AC-49: census ≥ 17 sites; floor unchanged |
| adjacency | R13 | ✅ covered (explicit) | AC-47: "unchanged" = same assertions and expected values; only specifiers and paths, in move commits |
| empty | R13 | ✅ covered (explicit) | AC-48: none skipped, todo or deleted; counts equal at start and end |
| ordering | R13 | ⛔ dismissed | Ordering is what these tests assert; no separate edge |
| precision | R13 | ⛔ dismissed | No numeric computation |
| adjacency | R14 | ✅ covered (explicit) | AC-50: the run is on the final code commit; a later code change needs a new run |
| empty | R14 | ✅ covered (explicit) | AC-51: a run executing zero tests fails |
| ordering | R14 | ⛔ dismissed | The fork suite already runs its files one at a time (shared Hardhat account nonce) |

## Prohibitions (must-NOT)

**Coverage:** 15/15 applicable prohibitions resolved · 0 unresolved (11 resolved, 4 dismissed)

| Prohibition (must-NOT statement) | Requirement | Status | Verification / Reason |
|----------------------------------|-------------|--------|------------------------|
| MUST NOT change, skip or delete a test assertion or expected value to make a move, split or break-up pass (NAC-1) | R2, R13 | resolved | test: the pure-move and split checks reject non-specifier changes to test files |
| MUST NOT fix a capital bug inside a move, split or break-up commit, or defer it silently (NAC-2) | R2, R5 | resolved | judgment: code review; D-STOP-THE-LINE re-surfacing |
| MUST NOT drop decision-rationale comments (NAC-3) | R2 | resolved | test: the split check's comment-text multiset (AC-6); break-ups by review |
| MUST NOT meet a size or dependency gate by exemption, inline disable, `warn` severity, unapproved path exception or line packing (NAC-4) | R3, R4, R12 | resolved | test: gate configs list no `src/` exemption; `npm run format:check` passes |
| MUST NOT export a helper extracted from a money-path function, or make it reachable without its caller's lock (NAC-5) | R5 | resolved | judgment: the phase code review checks every money-path break-up |
| MUST NOT let `app/main.ts` touch the DB, timers, network or bot state before the single-instance lock (NAC-6) | R6 | resolved | test: the `mainEntry` test carried to `app/main.ts` |
| MUST NOT change any env key's default or range through the schema (NAC-7) | R8 | resolved | test: env recordings for unset and valid values stay equal (AC-32) |
| MUST NOT print a secret key's value in a refusal or WARN (NAC-8) | R8 | resolved | test: malformed secret values; the message names the key and lacks the value |
| MUST NOT let a hung tick silence the wallet-floor or MEV health check for good (NAC-9) | R9 | resolved | test: an RPC that never answers; the next tick runs after the bound |
| MUST NOT change the DB schema or version 18, or migrate the live DB (NAC-10) | R7 | resolved | test: the schema-version constant and the migration recordings stay equal |
| MUST NOT start the bot on the real `.env` or live `data/bot.db` (NAC-11) | all | resolved | judgment: plan and review check; verification uses tests, import smoke and preflight |
| MUST NOT show a stale broadcast price as current | R10 | dismissed | Covered by AC-37's freshness bound and the existing failed-quote representation |
| MUST NOT let the fork run reach real mainnet | R14 | dismissed | The existing SAFE-02 `requireRealMainnetGate` rail enforces it and is unchanged |
| MUST NOT let timer disposal starve an in-flight sell of its timeout | R11 | dismissed | Covered by AC-42: drain first, then dispose |
| Secret-scanning / OWASP sensitive-data canon | R8 | dismissed | Canon, owned by `/gsd-secure-phase`; NAC-8 is minted only because the schema's refusal messages are new in this phase |

No wired-check descriptors are captured (soft capture). The test-tier items are Vitest tests or parts of the move and split checks, not `node --test` checks, and their paths are set at plan time.

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes                              |
|--------------------|-------|------|--------|------------------------------------|
| Goal Clarity       | 0.90  | 0.75 | ✓      | 13 domains, both size limits, OD-12/OD-63 ruled, three loops named |
| Boundary Clarity   | 0.88  | 0.70 | ✓      | All 16 files and 29 functions in scope; AUD-API-011/012 and AUD-DB-011/016 in; Phase 28/29/31 hand-offs explicit |
| Constraint Clarity | 0.86  | 0.65 | ✓      | Size gate order forced by measurement; test-run economy; bot stays off |
| Acceptance Criteria| 0.88  | 0.70 | ✓      | 51 pass/fail criteria + 11 negative criteria |
| **Ambiguity**      | 0.12  | ≤0.20| ✓      |                                    |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1 | Researcher | Six functions are each over 400 code lines; does Phase 27 break up money-path functions (OD-12)? | OD-12 ruled **decompose**: every file under 400 with no exemptions |
| 1 | Researcher | Which functions get the strict money-path treatment? | **Everything that moves money** (signs, submits, settles, decides a buy/sell/approval, or runs inside the nonce lock); the planner lists them and the operator approves |
| 1 | Researcher | What is the function size limit, and does it block? | **120 code lines, blocking CI** from the end of decomposition |
| 2 | Researcher + Simplifier | Build the config module on OD-63's typed schema now? | OD-63 ruled **typed-schema** in Phase 27; AUD-DB-011/016 closed here |
| 2 | Researcher + Simplifier | What happens to the unguarded async loops? | **D-33 skip rule for all**, landed as `behavior:` commits citing the ruling |
| 2 | Researcher + Simplifier | Definition of "no side effects on import" | **As proposed**: no file, timer, socket, env change, process listener or log; `registerSingleton` is the only exception |
| 3 | Boundary Keeper | How much of AUD-API-012? | **Close it fully**: skip rule, timeout on each quote, reuse of the exit monitor's price |
| 3 | Boundary Keeper | AUD-BUY-038 in Phase 27 or 29? | Operator chose Phase 27; it then turned out to be **already fixed in Phase 24** (plan 24-06, D-52; the question misread the register's "verified" status). Nothing to fix; its boot pins stay unchanged (AC-47) |
| 3 | Boundary Keeper | Should scripts read bot settings through the config module? | **Yes**; tooling-only variables may still be read directly |
| 4 | Failure Analyst | What proof for OD-12 break-ups, given the Phase 24 cut of deliberate-break checks? | **Pin + branch coverage**, measured once; no deliberate break |
| 4 | Failure Analyst | Fork rehearsal? | **One operator fork run at phase end** on the final layout |
| 4 | Failure Analyst | Lock the research matrix, or redraw it? | **Redraw from §4.1, differences listed, operator approves** at one checkpoint |
| Edge probe | — | `ETH_RPC_URL` vs a different `ALCHEMY_URL` | **`ETH_RPC_URL` wins + preflight WARN** |
| Edge probe | — | Maximum age of a reused exit-monitor price | **Two exit-poll intervals**; no new setting |
| Edge probe | — | Does the registry own one-shot timers too? | **Every timer, checked** |
| Edge probe | — | Remaining 51 edge resolutions | **Accepted as proposed** |
| Must-NOT probe | — | 11 prohibitions, 4 dismissals | **Accepted as proposed** |

Corrections made during the interview: the round-2 poll-loop question named four unguarded loops, but the anti-rug dry-run outcomes run already skips while running, so three loops remain (R9). The round-3 AUD-BUY-038 question assumed the finding was open, but it was fixed in Phase 24.

---

*Phase: 27-domain-restructure-runtime-seams*
*Spec created: 2026-12-15*
*Next step: /gsd-discuss-phase 27 — implementation decisions (how to build what's specified above)*
