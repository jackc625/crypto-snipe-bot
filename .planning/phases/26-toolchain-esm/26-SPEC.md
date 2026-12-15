# Phase 26: Toolchain & ESM — Specification

**Created:** 2026-12-10
**Ambiguity score:** 0.13 (gate: ≤ 0.20; 0.18 after round 3, 0.15 when the gate passed after round 4, 0.13 after the edge and must-NOT probes)
**Requirements:** 13 locked

## Goal

At the end of Phase 26:
- The bot and every root script run as ES modules under `node <file>.ts` (Node's built-in type stripping), started with `npm start`. ts-node is gone from the root package; `contracts/` keeps it until Phase 30.
- Tests run on Vitest 5 with no test dropped, shown by a committed count diff.
- `npm run lint` runs ESLint 10 with `strictTypeChecked` under the OD-4/OD-5 policies, reporting in CI without blocking.
- One root `nodenext` tsconfig type-checks `src/`, `test/` and `scripts/` with zero errors, and TypeScript 7 is the type-check gate.
- CI uses SHA-pinned actions with `permissions: contents: read` on Node 26 only.
- One Ctrl+C under the new start command triggers only stage-1 shutdown in Git Bash and PowerShell.
- Trading behavior is unchanged: no `behavior:` commit, and every recording compares equal.

## Background

Measured on `main` at 154e85a8 (2026-12-10), after Phase 25 merged:

- **Module system and runner.**
  - `package.json` has `"type": "commonjs"` and `"start": "ts-node src/main.ts"`. 15 npm scripts call ts-node: start, test:fork, backup:state, baselines:capture, preflight, pause, resume, db:init, db:upgrade, check:vi-mock, check:realpath-mocks, check:census, check:commits, check:recordings-compared and recordings:update. CI's mythril job runs `npx ts-node scripts/check-mythril-report.ts`.
  - 136 tracked files outside `.planning/` and the lockfile mention ts-node, 93 of them under `test/`.
  - The test harness spawns children through ts-node. `test/rails/spawnRailedChild.ts` allows only `-r ts-node/register` and `-r ts-node/register/transpile-only`. `test/rails/probes/duplicateLoadProbe.cjs` and `moduleScopeDb.cjs` require `ts-node/register/transpile-only`.
  - `contracts/` (Hardhat 2.26, TypeScript 5.8.3) has its own ts-node 10.9.2, which Hardhat 2 needs to load its TypeScript config.
- **CommonJS-only constructs in `src/`.**
  - `__filename` in the `registerSingleton` calls of `anti-rug/detector.ts`, `anti-rug/registry.ts`, `utils/exitManager.ts` and `utils/nonceAuthority.ts`, and in `utils/db.ts` (`findRepoRoot(__filename)`) and `utils/repoRoot.ts`.
  - `__dirname` in `api/routes/health.ts` (it reads `package.json`).
  - `require.main` in `guards/directEntry.ts`, whose own comment says Phase 26 must re-check it.
  - `createRequire(__filename)` in `utils/provider.ts`.
- **gramjs subpaths.** `src/telegramListener.ts` and `scripts/telegram-login.ts` import `telegram/sessions` and `telegram/events`. Research measured that these directory imports fail under ESM (`ERR_UNSUPPORTED_DIR_IMPORT`).
- **ethers and Flashbots.**
  - `src/utils/mevStrategies/flashbots.ts` uses `@flashbots/ethers-provider-bundle` 1.0.0, a CommonJS package, with an `ethers: $ethers` override, so there is one ethers package.
  - Under ESM the bot's `import` loads ethers' ESM build, while Flashbots' `require` loads the CommonJS build: two copies in one process. Duck typing works across them, but `instanceof` across the boundary fails.
  - The `realpath` Vitest project aliases bare `ethers` to `lib.commonjs`, which matches production under ts-node. `check:realpath-mocks` allows only that alias (WR-26).
  - Realpath scenarios `flashbots-v2`/`-v3` and their recordings cover the bundle path.
- **Tests.**
  - Vitest ^4.1.1 (locked 4.1.2) and `@vitest/coverage-v8` ^4.1.2. Four projects: unit, integration, realpath and fork. The fork project runs files sequentially (shared Hardhat account nonce).
  - Every project's `setupFiles` install the SAFE-02 rails, and `globalSetup` writes the rail ledger.
- **Lint.**
  - ESLint ^9.39.4 and typescript-eslint ^8.57.1 with `recommendedTypeChecked` plus the D-07 `restrict-plus-operands` rule.
  - There is no `lint` script and lint is not in CI. The milestone baseline was 350 errors / 22 warnings (`npx eslint src`, 2026-11-06).
- **TypeScript.**
  - TypeScript 5.8.3. `tsconfig.json` and `tsconfig.bot.json` are duplicates (commonjs / `node` resolution, `src` only). `tsconfig.fork24.json` covers a fork subset. `dashboard/tsconfig.json` uses `bundler` with noEmit, and `contracts/tsconfig.json` is separate. CI type-checks root, bot, dashboard and contracts.
  - `test/` and `scripts/` are not type-checked. A strict check over them with today's options finds 142 errors in 76 test files: 62 in test/realpath, 54 in test/unit, 10 in integration, 9 in fork, 6 in rails and 1 in fixtures. `scripts/` has 0. 27 of the errors are TS1343 (`import.meta` under commonjs) and go away under nodenext; 6 are TS1149 casing.
  - `@types/node` is ^22.19.15 at the root and 22.19.15 in `contracts/` (25-REVIEW IN-33, owner Phase 26).
- **TypeScript compiler-API consumers.**
  - `.planning/audit/tools/` (check.ts, fixed-bug-scan.ts, signing-census.ts, test-identity.ts).
  - The `scripts/` AST gates: capture-baselines, check-realpath-mocks, check-recordings-compared, check-signing-census, check-vi-mock-paths and red-proof-conversions.
  - About 50 AST source tests.
  - The Phase 24 proof hashes are TypeScript printer output, and 25-13 recorded that `check.ts --stage phase24` must re-run right after the TypeScript 7 change.
- **Shutdown.** The two-stage SIGINT/SIGTERM state machine lives in `src/bot.ts`, with `SIGINT_GRACE_MS`: the first signal starts graceful stage 1, and a second forces exit 130. STATE's operating note says to stop the bot by force-killing the ts-node PID, because npx swallows Ctrl+C on Windows with Git Bash.
- **Node.** `.nvmrc` holds 26.15.0 and `engines` requires ≥26.15.0, and CI already reads `.nvmrc` (Phase 25). Every script refuses Node below 26 (`scripts/lib/nodeFloor.ts`, 23 users), but `src/main.ts` has no floor check. The operator's global default is Node 24.18.0, and Node 24 also strips types.
- **CI (`.github/workflows/test.yml`).** `actions/checkout@v4`, `actions/setup-node@v4`, `dorny/paths-filter@v3` and `actions/setup-python@v5` are tag refs. There is no `permissions:` block.
- **Decisions.**
  - OD-4 (inline disables), OD-5 (`require-await`) and OD-23 (strictness target) are open in the ROADMAP Operator Decision Index. None has a card under `.planning/audit/decisions/`.
  - OD-7 (ESM) was decided at scoping, with stay-CommonJS as the fallback. OD-13 is ruled Node 26 only.
- **Planning-folder JS.** Four tracked `.js` orchestrator helpers sit under `.planning/phases/23-*/orchestrator/` and `24-*/orchestrator/`, inside the root package.

## Requirements

1. **Vitest 5, nothing dropped (TOOL-01)**: Tests run on Vitest 5, and every test that ran on Vitest 4 still runs.
   - Current: Vitest 4.1.2 in four projects. There is no count diff tooling for an upgrade.
   - Target:
     - `vitest` and `@vitest/coverage-v8` are on the current 5.x release.
     - A committed per-project, per-file count diff (Vitest 4 at the phase-start commit vs Vitest 5) explains every difference.
     - Fork cases are counted from the source, and the operator's single post-ESM fork run executes exactly that count.
     - The rails and the fork project's sequential file runs still hold.
     - No test is deleted, skipped or weakened to get green.
   - Acceptance: AC-01..AC-07, NAC-01..NAC-03.

2. **ESLint 10 configured, non-blocking (TOOL-02, OD-4, OD-5, OD-23)**: `npm run lint` applies the `strictTypeChecked` target under the ruled policies and reports in CI without blocking.
   - Current: ESLint 9 with `recommendedTypeChecked`, no `lint` script, not in CI, and OD-4/OD-5/OD-23 open.
   - Target:
     - ESLint 10 and typescript-eslint's current release, on the TypeScript 6 alias.
     - `npm run lint` covers `src/`, `test/`, `scripts/` and `dashboard/src`, with `strictTypeChecked` plus the D-07 rule.
     - OD-4: inline disable comments are rejected in `src/` and unused directives are reported. A rule that clashes with a deliberate fail-closed guard is handled only by a config-level exception with a written reason, never by deleting the guard.
     - OD-5: `require-await` is off with a written reason ("async marks the rejection channel").
     - A by-rule and by-file baseline is committed.
     - CI prints the counts and fails only on an ESLint crash or config error.
     - The rulings are recorded in the Decision Index and in cards.
       - *Note, D-19 (26-CONTEXT):* no decision card files for OD-4, OD-5, OD-23 or the D-10 exception. The rulings are recorded as rows in the ROADMAP Operator Decision Index, and as short notes in this SPEC where a ruling changed it.
     - No lint-driven code change touches `src/` in this phase.
   - Acceptance: AC-08..AC-14, NAC-04, NAC-05.

3. **One nodenext root tsconfig, tests and scripts typed (TOOL-04)**: The root project is one strict `nodenext` tsconfig over `src/`, `test/` and `scripts/` with zero errors.
   - Current: two duplicate commonjs tsconfigs plus a fork subset; `test/` and `scripts/` unchecked (142 errors in `test/`).
   - Target:
     - One root tsconfig: `module` and `moduleResolution` `nodenext`, `strict`, `erasableSyntaxOnly` and `verbatimModuleSyntax`, including `src/`, `test/` and `scripts/` (only listed deliberately invalid fixtures excluded).
     - Zero errors.
     - `tsconfig.bot.json` and `tsconfig.fork24.json` are deleted.
     - The dashboard keeps its `bundler` tsconfig.
     - Root `@types/node` is 26.x.
     - No error is suppressed or cast away.
   - Acceptance: AC-15..AC-19, NAC-06.

4. **TypeScript 7 is the type-check gate (TOOL-03)**: TS 7 `tsc` checks root and dashboard with zero errors in CI, and TS 6 serves only compiler-API consumers.
   - Current: TypeScript 5.8.3 everywhere.
   - Target:
     - TS 7 `tsc` reports zero errors on the root project and on `dashboard/tsconfig.json`, as the blocking CI type checks.
     - The `typescript` package name resolves to the TS 6 alias, used only by compiler-API consumers: typescript-eslint, dependency-cruiser, knip, the `scripts/` AST gates, the AST source tests and `.planning/audit/tools/`.
     - The TS 6 compiler also reports zero errors on root.
     - A tracked note says to remove the alias when typescript-eslint supports TS 7 (TOOL-F1, issue #12518).
       - *Note, D-15 (26-CONTEXT):* keep both compilers: TypeScript 7 for the type-check gate, the TypeScript 6 alias for lint and the compiler-API consumers. typescript-eslint 8.76.0 still declares `typescript >=4.8.4 <6.1.0`, and its TypeScript 7 support is an opt-in experimental mode that needs the unreleased 7.1. The tracked issue is #10940 (open); #12518 is closed and points there.
     - `check.ts --stage phase24` passes with no proof record or hash changed.
   - Acceptance: AC-20..AC-24, NAC-07.

5. **ES modules on Node type stripping, ts-node out of the root (TOOL-05)**: The root package is ESM, and everything in it runs as `node <file>.ts` with no loader, register hook or wrapper.
   - Current: CommonJS, run through ts-node by the bot, 15 npm scripts, CI's mythril gate and the test harness children.
   - Target:
     - `"type": "module"`.
     - ts-node is absent from the root `package.json` and lockfile.
     - `npm start` runs `node src/main.ts`, and every npm script, the CI mythril gate and every test-harness child run their `.ts` file with plain `node`.
     - Real Node still loads the env loader first and takes the process lock before any stateful module.
     - The `.planning` `.js` helpers still run.
     - `contracts/` keeps ts-node (Hardhat 2) until Phase 30.
   - Acceptance: AC-25..AC-30, NAC-08, NAC-09.

6. **Real-Node import smoke (TOOL-05)**: A real-Node script, not Vitest, proves every entry point imports cleanly and inertly.
   - Current: none. Vitest shims `require` and `__dirname`, so it cannot catch ESM breakage.
   - Target:
     - The smoke imports `src/main.ts`, `src/bot.ts`, every `package.json` script target and every `scripts/*.ts` outside `scripts/lib/`. Each runs in its own fresh process, with its own temp dir and `DB_PATH` and the inert test env.
     - Each import completes and its process exits by itself within 30 s.
     - No import takes the lock, opens a server or socket, opens a database outside its temp dir, or makes a network call.
     - The entry list is checked against the computed set.
     - The smoke blocks CI.
   - Acceptance: AC-31..AC-35.

7. **Module identity under ESM (D-NONCE-AUTHORITY-ALL)**: Each lock and registry singleton loads once, and the guards that prove it still fire.
   - Current: the SAFE-03 guards (`Symbol.for` registry, Windows path-casing alias) and the direct-entry guard are written for CommonJS (`__filename`, `require.main`).
   - Target:
     - In the bot's booted import graph each `registerSingleton` name registers exactly once; a script registers each at most once.
     - The duplicate-singleton guards fire under ESM, including through a path-casing alias, each RED-proven.
     - `node src/bot.ts` refuses direct execution.
     - No import cycle exists, type-only imports counted.
   - Acceptance: AC-36..AC-39.

8. **Flashbots path under ESM, tests load ethers as production does**: The bundle path is rehearsed on the harness and the fork, and real-path tests reproduce production's two-copy ethers setup.
   - Current: the realpath project forces the CommonJS ethers build everywhere (WR-26 alias), which matches production only under ts-node.
   - Target:
     - The realpath project has no ethers alias. Bot code loads the ESM build and the Flashbots library loads the CommonJS build, as in production.
     - `check:realpath-mocks` allows no alias.
     - A seam check fails the run when either copy lacks the fake transport.
     - The flashbots-v2/-v3 recordings compare equal.
     - Every `instanceof` in `src/` against a class from a dual-loaded package is removed or shown same-copy.
     - The operator's post-ESM fork run passes the Flashbots-path fork tests.
   - Acceptance: AC-40..AC-44, NAC-10, NAC-11.

9. **One Ctrl+C → stage 1 only (TOOL-06)**: Under the new start command, a single Ctrl+C in Git Bash and in PowerShell starts only graceful stage 1, and nothing is left running.
   - Current: npx/ts-node swallowed Ctrl+C on Windows with Git Bash. The operator stops the bot by force-killing its PID.
   - Target:
     - A test entry point installs the real two-stage handler without loading `src/bot.ts` or any trading module. It is started the same way `npm start` starts the bot (an npm script running `node <file>.ts` with the same flags).
       - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* if `npm start` fails the proof in Git Bash or PowerShell, the documented start command in both shells becomes Node 26's `node.exe` by full path running `src/main.ts`, this entry is then started the way that command starts the bot, and the proof is re-run in both shells under that command. `npm start` stays in `package.json` as `node src/main.ts`, so R5 and AC-26 are unchanged, but the docs say not to use it for real runs. If `npm start` passes in both shells, this requirement stands as written. Plan 26-13 records the outcome.
         - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.
     - In each shell, one Ctrl+C produces exactly one stage-1 line and no force-exit. The process exits by itself, the prompt returns, and no node process is left.
     - The operator runs it and the results are recorded.
     - The two-stage logic is unchanged.
   - Acceptance: AC-45..AC-47, NAC-12, NAC-13.

10. **Start command documented in the same plan (TOOL-07)**: Every operator-facing reference moves to the new command in the plan that changes it, and nothing names ts-node.
    - Current: README, `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`, `docs/operations/going-live.md`, `anti-rug-rollout.md`, `src/main.ts` and STATE operating notes name `npx ts-node` / `npm start` via ts-node.
    - Target:
      - The same plan updates the runbook, docs, `package.json` scripts, src comments and the STATE operating notes: start, stop, deliberate buy and the Node 26 path.
        - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* the command these references name is the one the proof leaves: `npm start` if it passes in both shells, as written. If `npm start` fails the proof in Git Bash or PowerShell, the documented start command in both shells becomes Node 26's `node.exe` by full path running `src/main.ts` — Git Bash: `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/main.ts`; PowerShell: `& "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/main.ts` — and the deliberate-buy command changes the same way (`… src/main.ts --deliberate-buy --chain <chain> --token <0x…> --amount <eth>`). `npm start` then stays in `package.json`, but the docs say not to use it for real runs. Plan 26-13 records the outcome.
          - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.
      - The stop note names the proven Ctrl+C.
      - `git grep ts-node`, excluding `contracts/` and `.planning/`, returns only an explicit allow-list with reasons.
      - Each documented command is one line, given for Git Bash and PowerShell where they differ.
    - Acceptance: AC-48..AC-51.

11. **CI pinned and least-privilege on Node 26 (CI-04)**: Actions are pinned by commit SHA, the token is read-only by default, and tests run on Node 26 only.
    - Current: tag refs (`@v4`, `@v3`, `@v5`), no `permissions:`, Node 26 from `.nvmrc` (Phase 25).
    - Target:
      - Every `uses:` is a 40-character SHA of the action's current release, with a `# vX.Y.Z` comment matching the tag it points to. A check rejects any unpinned `uses:`.
      - Top-level `permissions: contents: read`. A job may add only a read scope it needs, named with its reason, and the contracts paths-filter still works on a PR.
      - Node 26 from `.nvmrc`, with no matrix.
      - No existing blocking step becomes non-blocking.
      - The new TS 7 checks and the import smoke block; lint reports only.
    - Acceptance: AC-52..AC-55, NAC-14.

12. **Behavior-neutral proof for the phase**: Every commit leaves trading behavior unchanged, and every existing gate still works.
    - Current: Phase 23 tooling exists (`check:commits`, `check:recordings-compared`, `check:census`, the mock gates, knip, `check:cycles`).
    - Target:
      - No `behavior:` commit.
        - *Note, D-11 (26-CONTEXT):* amended to: no `behavior:` commit except operator-ruled finding fixes, each on a card, never inside a toolchain commit, and all after the final toolchain gate. The recordings-equal proof of the toolchain change therefore covers only toolchain commits. Capital bugs stay D-STOP-THE-LINE: escalated at once and never fixed inside a toolchain commit.
      - Recordings compare byte-equal at every wave gate, and a difference is investigated, never re-recorded.
      - The census count and lock status are unchanged.
      - Each existing gate passes, scans a non-zero file count and still fails on its violating fixture.
      - No runtime dependency changes.
    - Acceptance: AC-56..AC-60, NAC-15, NAC-16.

13. **Node floor at bot start**: The bot refuses to start on Node below 26.15.0.
    - Current: `src/main.ts` has no version check. `npm start` takes `node` from PATH, where the global default is Node 24.18, and Node 24 also strips types.
    - Target: `npm start` and `node src/main.ts` on Node below 26.15.0 refuse before the process lock or any stateful module loads. The message names 26.15.0, and the exit is non-zero. On 26.15.0 and above they proceed. This is a startup refusal, not a trading change: no recording changes and no `behavior:` commit, and it is recorded as a decision.
    - Acceptance: AC-61.

## Boundaries

**In scope:**
- Vitest 5 (`vitest`, `@vitest/coverage-v8`) with the per-project, per-file count diff; fork counted statically plus one operator post-ESM fork run
- ESLint 10 + typescript-eslint on the TS 6 alias with `strictTypeChecked`, `npm run lint` over `src/`, `test/`, `scripts/` and `dashboard/src`; OD-4 and OD-5 policies; lint baseline; non-blocking CI lint step; OD-4/OD-5/OD-23 (target) recorded as ruled
- One root `nodenext` tsconfig over `src/`, `test/` and `scripts/` at zero errors; `tsconfig.bot.json` and `tsconfig.fork24.json` deleted; root `@types/node` 26.x (IN-33 root half)
- TS 7 `tsc` as the blocking type check on root and dashboard (dashboard checked by the root compiler); the TS 6 alias for compiler-API consumers; TOOL-F1 note; `check.ts --stage phase24` re-run
- `"type": "module"`, the `.ts`-specifier conversion, CommonJS-construct replacement (`__filename`, `__dirname`, `require.main`, `createRequire`), gramjs subpath fix, ts-node removed from the root package, scripts, test harness and CI
- Real-Node import smoke, blocking in CI
- Singleton, guard and direct-entry proofs under ESM
- Realpath harness switched to production's ESM/CommonJS ethers split (WR-26 alias removed, realpath mock gate tightened); Flashbots rehearsal on harness and fork; `instanceof` census
- Ctrl+C proof under the `npm start` process chain in Git Bash and PowerShell (operator-run)
- Runbook, docs, scripts, src comments and STATE operating notes for the new command, in the same plan
- CI: SHA pins, `permissions: contents: read`, Node 26 only, the new blocking and report-only steps
- Node 26.15.0 floor at bot start
- The four `.planning` orchestrator `.js` helpers kept runnable under `type: module`

**Out of scope:**
- `contracts/` ts-node, TypeScript, `@types/node` and Hardhat: Phase 30 (HH-02..HH-05). Phase 26 touches `contracts/` only through CI pins, and IN-33's contracts half is re-owned to Phase 30.
  - *Note, D-14 (26-CONTEXT):* one more `contracts/` change: `contracts/scripts/deploy-honeypot-checker.ts` stops importing `../../src/utils/logger` and creates its own pino logger with the same settings (level from `LOG_LEVEL` or `info`, ISO time, no base fields, the same `module` child field), because with `"type": "module"` at the root its deploy command fails with `ERR_REQUIRE_ESM`. Nothing else under `contracts/` changes except CI pins in the workflow, and the deploy logic is untouched. The ban on contract deploys until Phase 30 stands; nobody runs a deploy to test this change.
- Domain moves, `src/utils/` removal, the 400-line gate, dependency-cruiser architecture rules, side-effect-free imports with `init()`, the single config module: Phase 27.
- Lint burn-down to zero, `noUncheckedIndexedAccess`, the type-coverage ratchet, lefthook (TOOL-08), the mechanism-mock rewrite, unused test locals, the IN-95 registry rename: Phase 28. Phase 26 configures lint; it changes no code for lint.
- Type-checking `.cjs`/`.js` files (`allowJs`/`checkJs`): not required by TOOL-04; Phase 28 may add it.
- Replacing the Flashbots library (DEPS-05), which removes the second ethers copy; the dashboard's own dependency and TypeScript upgrade; the scripts audit (HYG-03): Phase 29.
- Making lint blocking, coverage floors in CI, Dependabot, gitleaks, audit gates, supply-chain guards beyond SHA pins: Phase 31.
- Live proof of the ESM runtime on the submission path (D-EVIDENCE-BAR), and Ctrl+C at the deliberate-buy confirmation prompt: Phase 32.
- A Node version matrix: OD-13 ruled Node 26 only.
- `package.json#imports` aliasing: not required. The planner may use it only if Vitest, knip and dependency-cruiser are shown to resolve it.

## Constraints

- **Behavior-neutral.** No `behavior:` commit in this phase. Any trading difference found under Vitest 5 or ESM is investigated. A capital bug is escalated to the operator at once (D-STOP-THE-LINE) and is never fixed inside a toolchain commit; it may spawn a decimal phase.
- **Conventions.**
  - D-NONCE-AUTHORITY-ALL: a dual-loaded `withNonceLock` would split nonce authority.
  - D-ROLLBACK: ts-node is removed outright, with no dual start command and no ts-node fallback.
  - D-FORK-REHEARSAL.
  - D-EVIDENCE-BAR: ESM on the submission path is live-proven only at Phase 32.
- **OD-7 fallback.** If ESM hits a blocker Phase 26 cannot solve cleanly, the blocker goes to the operator with evidence, and only the operator's recorded ruling can keep the bot on CommonJS. If ruled, the bot stays CommonJS but still runs on plain `node` with type stripping (ts-node still removed). Vitest 5, ESLint 10, nodenext, TS 7, SHA-pinned CI, the Ctrl+C proof and the Node floor still ship.
- **TOOL-F1 re-check.** Versions are re-checked with `npm view` at plan time, not taken from research. If typescript-eslint then supports TypeScript 7, that is re-surfaced to the operator, never silently collapsed or kept.
- **Phase 24 proofs.** Proof hashes are TypeScript printer output, so every compiler-API consumer stays on the TS 6 alias. A type fix that touches a proof's call text carries a new assertion-edit record. Existing records and hashes are never edited.
- **Dependencies.** Changes are dev-only: runtime dependencies are unchanged and `npm audit --omit=dev` stays 0. `npm ci` must still pass without `--legacy-peer-deps` (Phase 25 DEPS-03) on Windows and Linux CI.
- **Safety.** The bot stays OFF. Never boot `src/bot.ts` or the trading loop to test. No live DB, real `.env`, mainnet or Telegram contact from any check. Fork runs are operator-run (`ETH_FORK_RPC_URL`).
- **Runtime.** Node 26.15.0 by absolute path, never `nvm use`. Operator-run commands are one line each.
- **Test-run economy.** Full-suite runs happen at wave gates, not per plan. Each gate step uses the workflow's one agent.

## Acceptance Criteria

**R1: Vitest 5**
- [ ] AC-01: `vitest` and `@vitest/coverage-v8` are on the current 5.x release, and `npm test`, `test:unit`, `test:integration`, `test:realpath`, `test:all` and `test:coverage` run on it.
- [ ] AC-02: A committed count diff lists, per project and per file, executed test counts (pass/skip/fail) for unit, integration and realpath under Vitest 4 at the phase-start commit and under Vitest 5. Every difference, even ±1 (e.g. from how `.each`/`.for` expand), names its cause, and no difference is unexplained.
- [ ] AC-03: A file that ran under Vitest 4 fails the diff if, under Vitest 5, it is absent, collects 0 tests, or reports "no test suite found".
- [ ] AC-04: Fork test cases are counted statically from `test/fork/**/*.test.ts`. The operator's post-ESM `npm run test:fork` run executes exactly that count, and each skip names its reason.
- [ ] AC-05: Under Vitest 5 the fork project still runs one file at a time, and the SAFE-02 rails install in every worker of every project. The rail tests pass, and `verify-prod-untouched` reports `untouched` with ledger `ok` after the first full Vitest 5 run.
- [ ] AC-06: Every test whose outcome changes under Vitest 5 or under ESM is traced to its cause. A money-path outcome change is escalated to the operator (D-STOP-THE-LINE).
- [ ] AC-07: The Vitest 5 count diff is committed before the commit that sets `"type": "module"`.

**R2: ESLint 10**
- [ ] AC-08: `eslint` is on the current 10.x and typescript-eslint on its current release, running on the TS 6 alias. `npm run lint` lints `src/`, `test/`, `scripts/` and `dashboard/src` with `strictTypeChecked` plus the D-07 `restrict-plus-operands` rule.
- [ ] AC-09: The lint report shows a non-zero file count for each of the four folders, and no file reports a parse or "not found in any project" error.
- [ ] AC-10: OD-4: an `eslint-disable` comment in `src/` is itself reported (inline config off), and unused disable directives are reported. Each config-level exception names its rule, its files and a written reason.
- [ ] AC-11: OD-5: `require-await` is off in the config, with its written reason.
- [ ] AC-12: Lint error and warning counts by rule and by file are committed as the Phase 26 lint baseline.
- [ ] AC-13: CI runs lint and prints the counts. Rule violations (ESLint exit 1) leave the build passing; an ESLint crash or config error (exit 2) fails it.
- [ ] AC-14: OD-4, OD-5 and the OD-23 strictness target (`strictTypeChecked`) are recorded as ruled in the ROADMAP Operator Decision Index and in decision cards.
  - *Note, D-19 (26-CONTEXT):* amended: no decision card files for OD-4, OD-5, OD-23 or the D-10 exception. The rulings are recorded as rows in the ROADMAP Operator Decision Index, and as short notes in this SPEC where a ruling changed it. Finding IDs under D-11 are unaffected.

**R3: Root tsconfig**
- [ ] AC-15: The root has one tsconfig with `module` and `moduleResolution` `nodenext`, `strict`, `erasableSyntaxOnly` and `verbatimModuleSyntax`, including `src/`, `test/` and `scripts/`. `tsconfig.bot.json` and `tsconfig.fork24.json` are deleted, and nothing (CI included) references them.
- [ ] AC-16: Every `.ts` file under `src/`, `test/` and `scripts/` is in the root program, compared against `git ls-files`, except listed deliberately invalid fixtures, each with its reason.
- [ ] AC-17: The type check reports zero errors over the root program.
- [ ] AC-18: Root `@types/node` is on 26.x. IN-33 is marked fixed for root and re-owned to Phase 30 for `contracts/`.
- [ ] AC-19: `dashboard/tsconfig.json` keeps `moduleResolution: bundler`.

**R4: TypeScript 7 gate**
- [ ] AC-20: TS 7 `tsc` reports zero errors on the root project and on `dashboard/tsconfig.json`. These are the blocking CI type-check steps.
- [ ] AC-21: The `typescript` package name resolves to the TS 6 alias. typescript-eslint, dependency-cruiser, knip, the `scripts/` AST gates, the AST source tests and `.planning/audit/tools/` run on it, and nothing else uses TS 6.
- [ ] AC-22: The TS 6 compiler also reports zero errors on the root program.
- [ ] AC-23: REQUIREMENTS TOOL-F1 and `docs/DEVELOPMENT.md` record removing the alias once typescript-eslint supports TypeScript 7 (issue #12518).
  - *Note, D-15 (26-CONTEXT):* the removal note names issue #10940 (open); #12518 is closed and points there. Both compilers stay until then.
- [ ] AC-24: `check.ts --stage phase24` passes after the switch. No existing proof record or hash changed; only new assertion-edit records were added, for type fixes that touch proof call text.

**R5: ESM and type stripping**
- [ ] AC-25: `package.json` has `"type": "module"`. ts-node is absent from the root `package.json` and lockfile, and root `npm ls ts-node` is empty.
- [ ] AC-26: `npm start` runs `node src/main.ts`. Every `package.json` script and the CI mythril gate run their `.ts` target with plain `node`: no ts-node, tsx, `--import`, `--loader` or `-r`.
- [ ] AC-27: `spawnRailedChild` accepts only plain `node <file>.ts` children and still refuses `-r`, `--import` and `--loader`. The SAFE rails' RED tests (process lock, singleton guards, DB guards, vi.mock gate) pass with children started that way.
  - *Note, D-17 (3) (26-CONTEXT), reading:* test children that load no bot code stay as they are, including `childProbe.cjs` and `ledgerPidReuseProbe.cjs`, which test the CommonJS rail itself. Children that load `src/` or register ts-node become `.ts` files. Every `-r`, `--import` and `--loader` is still refused.
- [ ] AC-28: Under real Node, `src/main.ts`'s env loader evaluates first, and no stateful module (config, db, logger, notifier, bot) evaluates before the process lock is taken. This is shown by a real-Node import-order probe, not Vitest.
  - *Note, D-17 (4) (26-CONTEXT), reading:* the Node version check runs first, then the env loader. No stateful module loads before the lock.
- [ ] AC-29: The four tracked `.planning` orchestrator `.js` helpers still run under `type: module` (renamed `.cjs` or shown ESM-safe).
- [ ] AC-30: `contracts/` still installs, type-checks and compiles on its own ts-node and Hardhat 2. Its files are unchanged except CI pin edits in the workflow.
  - *Note, D-14 (26-CONTEXT):* amended: `contracts/scripts/deploy-honeypot-checker.ts` also changes. It stops importing `../../src/utils/logger` and creates its own pino logger with the same settings (level from `LOG_LEVEL` or `info`, ISO time, no base fields, the same `module` child field). The deploy logic is untouched, and the command keeps its `npx ts-node` form, so the places that name it go on AC-49's allow-list with this reason. The ban on contract deploys until Phase 30 stands; nobody runs a deploy to test this change.

**R6: Import smoke**
- [ ] AC-31: A real-Node smoke script (not Vitest) imports `src/main.ts`, `src/bot.ts`, every `package.json` script target and every `scripts/*.ts` outside `scripts/lib/`. Each runs in its own fresh process, with its own temp dir and `DB_PATH` and the inert test env.
- [ ] AC-32: Each import completes, and its process exits by itself within 30 s. A process kept alive by an open handle (listener, socket, timer) fails. No import takes the process lock, opens a server or socket, creates or opens a database outside its temp dir, or makes a network call.
- [ ] AC-33: The smoke fails when its entry list is empty or differs from the computed set.
- [ ] AC-34: Every runtime dependency's import form loads in the smoke, including named imports from CommonJS packages (better-sqlite3, pino, the gramjs `telegram` subpaths, `@flashbots/ethers-provider-bundle`).
- [ ] AC-35: The smoke runs in CI and fails the build on any failure.

**R7: Module identity**
- [ ] AC-36: In the booted import graph of `src/main.ts`, each `registerSingleton` name registers exactly once. A script registers each at most once.
- [ ] AC-37: The SAFE-03 duplicate-singleton guards fire under ESM, including for an import through a path-casing alias. Each is RED-proven by a test that fails when the guard is removed.
- [ ] AC-38: `node src/bot.ts` refuses direct execution under ESM.
- [ ] AC-39: `check:cycles` reports 0 cycles, type-only imports counted.

**R8: Flashbots and ethers**
- [ ] AC-40: The realpath project has no ethers alias. Real-path tests load the ESM build for bot code and the CommonJS build inside the Flashbots library, and `check:realpath-mocks` allows no alias.
- [ ] AC-41: A seam check fails the run when either ethers copy lacks the fake transport.
- [ ] AC-42: The `flashbots-v2` and `flashbots-v3` realpath scenarios pass under ESM, with their recordings byte-equal.
- [ ] AC-43: A census lists every `instanceof` in `src/` whose right side is a class from a package that loads in both builds. Each is removed or shown to see same-copy objects only.
- [ ] AC-44: The operator's post-ESM fork run passes the Flashbots-path fork tests.

**R9: Ctrl+C**
- [ ] AC-45: A test entry point installs the real two-stage SIGINT handler without importing `src/bot.ts` or any trading module. It is started the way `npm start` starts the bot: an npm script running `node <file>.ts` with the same node flags.
  - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* if `npm start` fails the proof in Git Bash or PowerShell, the documented start command in both shells becomes Node 26's `node.exe` by full path running `src/main.ts`, and this entry is then started the way that documented command starts the bot. If `npm start` passes in both shells, AC-45 stands as written. Plan 26-13 records the outcome.
    - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.
- [ ] AC-46: In Git Bash and in PowerShell, one Ctrl+C produces exactly one stage-1 line ("Graceful shutdown begun (two-stage SIGINT)") and no force-exit (no exit 130, no second-signal line). The process exits by itself, the prompt returns, and a process listing shows no leftover node process. The operator's results are recorded.
  - *Note, D-06 (26-CONTEXT), pass rule:* the proof passes only if the prompt returns after the bot process has exited. A prompt that returns while the bot is still in stage 1 fails the proof, even if the bot exits on its own later.
  - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* if `npm start` fails the proof in Git Bash or PowerShell, the proof is re-run in both shells under D-07's direct node command. If `npm start` passes in both shells, AC-46 stands as written. Plan 26-13 records the outcome.
    - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.
- [ ] AC-47: The two-stage state machine's logic (grace period, force-exit on a second signal) is unchanged: a verbatim move is allowed, its function body is identical, and its existing tests pass unedited.
  - *Note, D-17 (2) (26-CONTEXT), reading:* "unedited" means no change to assertions, titles or setup in the two-stage shutdown tests. Their import paths and the two type errors at lines 169-170 may change.

**R10: Docs**
- [ ] AC-48: The plan that changes the start command also updates `docs/operations/*.md`, `README.md`, `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`, `package.json` scripts, src comments that name the old command, and the STATE.md operating notes (start, stop, deliberate buy, Node 26 path).
  - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* the documented command these places carry is `npm start` if it passes the proof in both shells. If it fails in Git Bash or PowerShell, the documented start command in both shells becomes Node 26's `node.exe` by full path running `src/main.ts`, the deliberate-buy command changes the same way, and the docs say not to use `npm start` for real runs. Plan 26-13 records the outcome.
    - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.
- [ ] AC-49: `git grep -n ts-node`, excluding `contracts/` and `.planning/`, returns only an explicit allow-list, each entry with its reason.
- [ ] AC-50: Each documented operator command is a single line, given for Git Bash and PowerShell where they differ.
- [ ] AC-51: STATE's stop instruction names the proven single Ctrl+C.
  - *Note, D-07 (26-CONTEXT), conditional on the Ctrl+C proof:* the proven Ctrl+C is the one under the command the proof leaves documented: `npm start` if it passes in both shells, otherwise D-07's direct node command. Plan 26-13 records the outcome.
    - *Outcome, plan 26-13 (2026-12-15):* D-07 applied. Git Bash under `npm run ctrlc:proof` failed D-06 (one stage-1 line, no second-signal line, but the prompt returned before `EXITING`; no process left afterwards). Git Bash and PowerShell under direct node (`node.exe` by full path) both passed (one stage-1 line, no second-signal line, `EXITING` before the prompt, no process left). PowerShell under npm was not run: D-07 applies once either shell fails under npm and changes the command in both, so that run could not change the outcome. D-08 (`winpty`) not needed.

**R11: CI**
- [ ] AC-52: Every `uses:` in `.github/workflows/` is pinned to a 40-character commit SHA with a trailing `# vX.Y.Z` comment, and the SHA is the commit that tag points to at pin time. A check fails on any `uses:` not pinned that way.
- [ ] AC-53: Workflows declare top-level `permissions: contents: read`. A job adds only a read scope it needs, named with its reason. On a PR that touches `contracts/**`, `detect-contract-changes` reports `contracts=true` in a real CI run.
- [ ] AC-54: Tests run on Node 26 from `.nvmrc` with no version matrix. A Node 26 failure is recorded as a finding, never allowlisted.
- [ ] AC-55: CI adds the TS 7 type checks and the import smoke as blocking steps and lint as report-only, and every step that blocked before still blocks.

**R12: Behavior-neutral proof**
- [ ] AC-56: No commit in the phase has a `behavior:` subject, and `check:commits` passes.
  - *Note, D-11 (26-CONTEXT):* amended to: no `behavior:` commit except operator-ruled finding fixes, each on a card, never inside a toolchain commit, and all after the final toolchain gate. After any such fix lands, the gate runs once more.
- [ ] AC-57: A full realpath run at each wave gate compares every recording byte-equal, and `check:recordings-compared` passes. Any difference, including a path that became a `file://` URL in a logged stack, is investigated as a trace difference.
- [ ] AC-58: The signing census count and per-site lock status are unchanged. `check:census` passes, including `--check-floor-history`.
- [ ] AC-59: Each existing gate (`check:vi-mock`, `check:realpath-mocks`, `check:census`, `check:commits`, `check:recordings-compared`, knip, `check:cycles`) passes, reports a non-zero scanned-file count, and fails on its violating fixture.
- [ ] AC-60: Runtime dependencies in `package.json` are unchanged, and `npm audit --omit=dev` reports 0.

**R13: Node floor**
- [ ] AC-61: `npm start` and `node src/main.ts` on Node below 26.15.0 refuse before the process lock or any stateful module loads, with a message naming 26.15.0 and a non-zero exit. On 26.15.0 and above they proceed. This is proven by a test of the check with versions below, at and above the floor, plus a real-Node probe showing it runs before the lock.
  - *Note, D-17 (1) (26-CONTEXT), reading:* Node older than 22.18 can't open a `.ts` file, so it refuses to start with Node's own error and a non-zero exit, without naming 26.15.0. From 22.18 up to the floor, the bot's own message names 26.15.0.

**Negative criteria (must-NOT, from the prohibition probe)**
- [ ] NAC-01: No test is deleted, newly skipped (`.skip`, `.skipIf`, `.todo`) or moved out of a project's include to make the suite pass under Vitest 5 or ESM.
- [ ] NAC-02: No assertion is weakened (loosened matcher, widened tolerance, dropped `expect`) to make a test pass under Vitest 5 or ESM.
- [ ] NAC-03: No SAFE rail or existing gate is weakened, bypassed or given a new exemption to make the toolchain work.
- [ ] NAC-04: No lint autofix or lint-driven code change touches `src/` in this phase.
- [ ] NAC-05: No `strictTypeChecked` rule is turned off or downgraded beyond the recorded OD-4/OD-5 exceptions. The effective config (`--print-config`) differs from the preset only by those.
  - *Note, OD-4 with D-09, OD-5 and D-10 (26-CONTEXT):* the allowed differences are three. OD-4: inline config is off in `src/`, and unused directives are reported; in `test/`, `scripts/` and `dashboard/src` an inline `eslint-disable` comment is allowed only with a written reason (`// eslint-disable-next-line <rule> -- <reason>`), with unused directives reported there as in `src/` (D-09). OD-5: `require-await` is off with its written reason. D-10: the plain-JS files in lint scope get only the untyped rules, via typescript-eslint's `disableTypeChecked` for `**/*.{cjs,mjs,js}`, a written config exception because typed rules need `allowJs`, which this SPEC leaves to Phase 28.
- [ ] NAC-06: No type error is resolved by adding `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `as any` or `as unknown as`, or by excluding files beyond the listed fixtures.
  - *Note, D-16 (26-CONTEXT), reading:* one `paths` entry in the root tsconfig points the type checker at one set of `ethers` typings for both builds. It is not a cast or a suppression, and Node ignores it at run time. It carries a comment with the reason and the removal point: Phase 29 (DEPS-05), when the Flashbots library is replaced. No other `paths` entry is covered by this ruling.
- [ ] NAC-07: No Phase 24 proof record or hash is edited or regenerated.
- [ ] NAC-08: No ts-node, tsx, loader or register path (`--import`, `--loader`, `-r`) remains as a start command or fallback in the root package, scripts, test harness or CI.
- [ ] NAC-09: No module load is wrapped in a catch that lets the process continue after a failed import.
- [ ] NAC-10: No dependency is patched or modified (patch-package, postinstall edits, copied library code) to make ESM work.
- [ ] NAC-11: No submission route or fallback changes (e.g. a failed private bundle routed to the public mempool) as part of the toolchain work.
- [ ] NAC-12: No check boots `src/bot.ts` or the trading loop, or touches the live DB, the real `.env`, mainnet or Telegram, including the Ctrl+C proof and the import smoke.
- [ ] NAC-13: The two-stage shutdown logic is not changed to pass the Ctrl+C test.
- [ ] NAC-14: No existing blocking CI step becomes non-blocking (`continue-on-error`, `|| true`). Only the new lint step reports without failing.
- [ ] NAC-15: No golden-master recording under `test/realpath/recordings/` is re-recorded or edited.
- [ ] NAC-16: No capital bug found during the work is fixed inside a toolchain commit; it is escalated.
- [ ] NAC-17: The bot does not stay on CommonJS without the operator's recorded OD-7 ruling.

## Edge Coverage

**Coverage:** 41/41 applicable edges resolved (30 explicit, 11 dismissed) · 0 unresolved

35 rows came from the edge-probe engine and 6 were added by review (marked +).

| Category | Requirement | Status | Resolution / Reason |
|----------|-------------|--------|---------------------|
| boundary | R1 | ✅ covered | AC-02: every per-file difference, even ±1, names its cause |
| adjacency | R1 | ⛔ dismissed | Project include globs are disjoint by top folder (test/unit, integration, realpath, fork), so no file is counted twice |
| empty | R1 | ✅ covered | AC-03: missing, zero-test or "no test suite found" files fail the diff |
| ordering | R1 | ⛔ dismissed | Outcomes are compared per test identity, not run order; order-dependence shows as an outcome change (AC-06) |
| precision | R1 | ⛔ dismissed | Whole-number counts, no rounding |
| concurrency | R1 | ✅ covered | AC-05: fork files stay sequential; rails install in every worker; verify-prod-untouched `untouched` |
| concurrency | R2 | ⛔ dismissed | Lint reads source only; no `--fix`, no committed cache (NAC-04) |
| empty + | R2 | ✅ covered | AC-09: non-zero file count per folder, no "not found in any project" errors |
| boundary + | R2 | ✅ covered | AC-13: violations (exit 1) pass, crash or config error (exit 2) fails |
| unclassified | R3 | ✅ covered | AC-16: every `.ts` under src/test/scripts is in the program except listed fixtures |
| idempotency | R4 | ⛔ dismissed | noEmit with no incremental cache; a re-run has no state to differ on |
| concurrency | R4 | ⛔ dismissed | The type check is read-only |
| adjacency + | R4 | ✅ covered | AC-22: the TS 6 compiler also reports zero errors (lint and AST gates see a type-correct program) |
| adjacency | R5 | ✅ covered | AC-34: CommonJS named imports (better-sqlite3, pino, telegram, flashbots) load under real Node |
| adjacency + | R5 | ✅ covered | AC-29: `.planning` `.js` helpers still run under `type: module` |
| empty | R5 | ✅ covered | AC-15: `erasableSyntaxOnly` makes non-strippable syntax a type error |
| ordering | R5 | ✅ covered | AC-28: env loader first, lock before any stateful module, real-Node probe |
| idempotency | R5 | ✅ covered | AC-36: each singleton registers exactly once (via R7) |
| concurrency | R5 | ✅ covered | AC-27: plain `node` children only; rails' RED tests pass that way |
| adjacency | R6 | ✅ covered | AC-31: one fresh process per entry, own temp dir and `DB_PATH` |
| empty | R6 | ✅ covered | AC-33: empty or mismatched entry list fails |
| ordering | R6 | ⛔ dismissed | Each entry runs in its own process, so order cannot affect results |
| concurrency | R6 | ✅ covered | AC-32: each process exits by itself within 30 s; an open handle fails |
| adjacency | R7 | ✅ covered | AC-37: path-casing alias trips the guard under ESM, RED-proven |
| empty | R7 | ✅ covered | AC-36: exactly once in the booted graph, at most once in a script |
| ordering | R7 | ✅ covered | AC-39: zero cycles with type-only imports counted (no ESM TDZ crash) |
| unclassified | R8 | ✅ covered | AC-41 seam check on both copies; AC-43 `instanceof` census; AC-42 flashbots recordings equal |
| unclassified | R9 | ✅ covered | AC-46: process exits by itself, prompt returns, no leftover node process, both shells |
| boundary + | R13 | ✅ covered | AC-61: refuse below 26.15.0 before the lock (operator ruling, edge probe) |
| concurrency + | R9 | ⛔ dismissed | Ctrl+C at the deliberate-buy prompt: prompt code and stdin handling are unchanged by this phase, and testing it requires booting the bot (forbidden). Note for Phase 32's re-entry rehearsal (operator ruling, edge probe) |
| empty | R10 | ✅ covered | AC-49: `git grep ts-node` allow-list only; AC-25: `npm ls ts-node` empty |
| encoding | R10 | ✅ covered | AC-50: one-line commands, Git Bash and PowerShell where they differ |
| concurrency | R10 | ⛔ dismissed | TOOL-07's unit is the plan; the phase reaches main through one PR, so main never holds the command without the docs |
| adjacency | R11 | ✅ covered | AC-52: a check fails on any `uses:` not pinned to a 40-character SHA |
| empty | R11 | ✅ covered | AC-53: read-only default, named read-scope additions, paths-filter proven on a PR |
| ordering | R11 | ✅ covered | AC-52: `# vX.Y.Z` comment matches the tag's commit |
| boundary | R12 | ✅ covered | AC-57: byte-equal recordings; a path→`file://` change is a trace difference |
| adjacency | R12 | ⛔ dismissed | Phase 26 moves no file (moves are Phase 27), so census site locations are stable |
| empty | R12 | ✅ covered | AC-59: each gate scans a non-zero file count and fails on its fixture |
| ordering | R12 | ✅ covered | AC-07: count diff committed before `type: module` |
| precision | R12 | ⛔ dismissed | Byte comparison, no numeric rounding |

## Prohibitions (must-NOT)

**Coverage:** 17/17 applicable prohibitions resolved (13 test, 4 judgment) · 0 unresolved

Canon referrals (not minted here): action-SHA authenticity and least-privilege token scopes are standard CI supply-chain security, owned by /gsd-secure-phase and Phase 31. No wired-check descriptors were captured, since no such checks exist yet. Test-tier rows stay fail-closed downstream until the planner names their checks.

| Prohibition (must-NOT statement) | Requirement | Status | Verification / Reason |
|----------------------------------|-------------|--------|------------------------|
| MUST NOT delete, newly skip or move out of a project's include any test to get green under Vitest 5 or ESM | R1 | resolved | test: count diff (AC-02/AC-04) plus a scan of the phase diff for added `.skip`/`.skipIf`/`.todo` (NAC-01) |
| MUST NOT weaken an assertion to pass under Vitest 5 or ESM | R1 | resolved | judgment: review of every edited assertion line (NAC-02) |
| MUST NOT weaken, bypass or exempt a SAFE rail or existing gate to make the toolchain work | R1, R12 | resolved | test: rail RED tests pass and each gate fails on its fixture (AC-27, AC-59; NAC-03) |
| MUST NOT apply lint autofix or any lint-driven change to `src/` | R2 | resolved | test: no phase commit of type `lint:` and no `--fix` output touches `src/` (NAC-04) |
| MUST NOT turn off or downgrade a `strictTypeChecked` rule beyond the recorded OD-4/OD-5 exceptions | R2 | resolved | test: `--print-config` diff against the preset lists only recorded exceptions (NAC-05) |
| MUST NOT reach zero type errors with suppressions, `any` casts or extra exclusions | R3, R4 | resolved | test: phase-diff scan for added `@ts-ignore`/`@ts-nocheck`/`@ts-expect-error`/`as any`/`as unknown as`; exclusion list matches AC-16 (NAC-06) |
| MUST NOT edit or regenerate a Phase 24 proof record or hash | R4 | resolved | test: existing proof files unchanged in the phase diff; `check.ts --stage phase24` passes (AC-24, NAC-07) |
| MUST NOT keep a ts-node, tsx, loader or register path as a start command or fallback | R5 | resolved | test: scan of package.json, CI and the harness spawn allow-list (AC-26, AC-27, NAC-08) |
| MUST NOT wrap a module load in a catch that continues after a failed import | R5 | resolved | judgment: review of every dynamic `import()` and load site touched (NAC-09) |
| MUST NOT patch or modify a dependency to make ESM work | R8 | resolved | test: no `patches/`, no added install scripts, lockfile integrity for ethers and flashbots unchanged (NAC-10) |
| MUST NOT change any submission route or fallback as part of toolchain work | R8, R12 | resolved | test: recordings byte-equal, census unchanged, `check:commits` (AC-57, AC-58, NAC-11) |
| MUST NOT boot the bot or touch live DB/.env/mainnet/Telegram for any check | R9, R6 | resolved | test: the Ctrl+C entry's import graph excludes `src/bot.ts`; smoke uses inert env and temp `DB_PATH`; verify-prod-untouched (NAC-12) |
| MUST NOT change the two-stage shutdown logic to pass the Ctrl+C test | R9 | resolved | test: identical function body and unedited handler tests (AC-47, NAC-13) |
| MUST NOT make an existing blocking CI step non-blocking | R11 | resolved | test: workflow scan for `continue-on-error`/`\|\| true` outside the lint step (AC-55, NAC-14) |
| MUST NOT re-record or edit a golden-master recording | R12 | resolved | test: no diff under `test/realpath/recordings/`; `check:commits` (NAC-15) |
| MUST NOT fix a capital bug inside a toolchain commit | R12 | resolved | judgment: escalation record per D-STOP-THE-LINE (NAC-16) |
| MUST NOT stay on CommonJS without the operator's recorded OD-7 ruling | R5 | resolved | judgment: decision record present if `type` is not `module` at phase end (NAC-17) |

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes |
|--------------------|-------|------|--------|-------|
| Goal Clarity       | 0.88  | 0.75 | ✓      | ts-node scope, start command and ESM fallback locked |
| Boundary Clarity   | 0.85  | 0.70 | ✓      | contracts/, @types/node, dashboard and Phase 27-32 handoffs explicit |
| Constraint Clarity | 0.85  | 0.65 | ✓      | Behavior-neutral, Phase 24 proofs, TOOL-F1 re-check, dev-only deps |
| Acceptance Criteria| 0.90  | 0.70 | ✓      | 61 pass/fail criteria plus 17 negative criteria |
| **Ambiguity**      | 0.13  | ≤0.20| ✓      | 0.34 before the interview |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1 | Researcher | Which ts-node users leave it? | The whole root package: bot, scripts, test harness children and CI. `contracts/` keeps ts-node for Hardhat 2 until Phase 30 |
| 1 | Researcher | What does the operator type to start the bot? | `npm start` stays the one documented command (runs `node src/main.ts`), and the Ctrl+C proof runs under it |
| 1 | Researcher | What does "test/ and scripts/ type-checked" mean? | Zero errors with the same strict settings as `src/`, in CI; Phase 24 proof edits carry assertion-edit records |
| 2 | Researcher + Simplifier | OD-4 inline disables | Zero inline disables in `src/`; clashes handled by config-level exceptions with written reasons, never by deleting guards |
| 2 | Researcher + Simplifier | OD-5 `require-await` | Off in config with the written reason; `async` is never stripped where callers use `.catch` |
| 2 | Researcher + Simplifier | What does CI do with the new checks? | Zero-baseline checks (TS 7, import smoke) block; lint reports counts only |
| 3 | Boundary Keeper | Where does `@types/node` move to 26? | Root now; `contracts/` in Phase 30 |
| 3 | Boundary Keeper | How is the fork project counted? | Static count, then one operator post-ESM fork run that must execute exactly that count |
| 4 | Failure Analyst | Which ethers build do real-path tests load? | Production's split: ESM for bot code, CommonJS inside Flashbots; alias removed and realpath gate tightened |
| 4 | Failure Analyst | Who triggers the OD-7 CommonJS fallback? | Escalated to the operator, ruling required; the rest of the phase ships either way |
| Edge probe | Seed Closer | Bot start on Node below 26? | Refuse below 26.15.0 before the lock (new R13) |
| Edge probe | Seed Closer | Ctrl+C at the deliberate-buy prompt? | Dismissed (unchanged code; testing needs a bot boot); noted for Phase 32 |
| Edge probe | Seed Closer | 39 drafted edge resolutions | Accepted as drafted |
| Must-NOT probe | Seed Closer | 17 prohibitions | Accepted as drafted |

Defaults set by Claude, not operator answers (the planner may question them):
*Note, D-03, D-04 and D-11 (26-CONTEXT):* D-03 and D-04 turn five of these defaults into operator rulings, and D-11 amends the sixth.
- `dashboard/src` is in lint scope, because Phase 28 SC1 lints `dashboard/` to zero.
  - *Note, D-04 (1):* operator ruling.
- The dashboard keeps `bundler` resolution (Vite-bundled browser code).
  - *Note, D-04 (2):* operator ruling.
- The dashboard is type-checked by the root TS 7 compiler, while its own TypeScript dependency waits for Phase 29.
  - *Note, D-04 (3):* operator ruling.
- Zero `behavior:` commits, from the roadmap's "trading behavior is unchanged".
  - *Note, D-11:* amended to: no `behavior:` commit except operator-ruled finding fixes, each on a card, never inside a toolchain commit, and all after the final toolchain gate.
- The count baseline is Vitest 4 at the phase-start commit.
  - *Note, D-04 (4):* operator ruling.
- The OD-23 target is `strictTypeChecked`, per TOOL-02.
  - *Note, D-03 (OD-23 target):* operator ruling. typescript-eslint is pinned to an exact version, because its docs say the strict configs are not stable under semver. `noUncheckedIndexedAccess`, type-coverage and the coverage floors stay with Phase 28.

---

*Phase: 26-toolchain-esm*
*Spec created: 2026-12-10*
*Next step: /gsd-discuss-phase 26 (implementation decisions: how to build what's specified above)*
