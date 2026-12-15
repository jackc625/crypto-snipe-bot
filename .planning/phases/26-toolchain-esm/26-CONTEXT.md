# Phase 26: Toolchain & ESM - Context

**Gathered:** 2026-12-10
**Status:** Ready for planning

<domain>
## Phase Boundary

The bot and every root script run as ES modules under `node <file>.ts` (Node's built-in type stripping), with ts-node gone from the root package. Tests run on Vitest 5 with none dropped. ESLint 10 is configured and reports in CI without blocking. One root `nodenext` tsconfig type-checks `src/`, `test/` and `scripts/`, with TypeScript 7 as the type-check gate. CI is SHA-pinned on Node 26 only. A single Ctrl+C is proven to start only stage-1 shutdown. Trading behavior is unchanged.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**13 requirements are locked.** See `26-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `26-SPEC.md` before planning or implementing. Requirements are not duplicated here. This discussion amends the SPEC in three places (D-07, D-09/D-10, D-11); see "Traceability edits this phase makes" below.

**In scope (from SPEC.md):**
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

**Out of scope (from SPEC.md):**
- `contracts/` ts-node, TypeScript, `@types/node` and Hardhat: Phase 30 (HH-02..HH-05). Phase 26 touches `contracts/` only through CI pins, and IN-33's contracts half is re-owned to Phase 30.
- Domain moves, `src/utils/` removal, the 400-line gate, dependency-cruiser architecture rules, side-effect-free imports with `init()`, the single config module: Phase 27.
- Lint burn-down to zero, `noUncheckedIndexedAccess`, the type-coverage ratchet, lefthook (TOOL-08), the mechanism-mock rewrite, unused test locals, the IN-95 registry rename: Phase 28. Phase 26 configures lint; it changes no code for lint.
- Type-checking `.cjs`/`.js` files (`allowJs`/`checkJs`): not required by TOOL-04; Phase 28 may add it.
- Replacing the Flashbots library (DEPS-05), which removes the second ethers copy; the dashboard's own dependency and TypeScript upgrade; the scripts audit (HYG-03): Phase 29.
- Making lint blocking, coverage floors in CI, Dependabot, gitleaks, audit gates, supply-chain guards beyond SHA pins: Phase 31.
- Live proof of the ESM runtime on the submission path (D-EVIDENCE-BAR), and Ctrl+C at the deliberate-buy confirmation prompt: Phase 32.
- A Node version matrix: OD-13 ruled Node 26 only.
- `package.json#imports` aliasing: not required. The planner may use it only if Vitest, knip and dependency-cruiser are shown to resolve it.

</spec_lock>

<decisions>
## Implementation Decisions

### Process (carried forward)
- **D-01 (carried from Phase 25 D-01):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's order constraints (for example AC-07: the Vitest 5 count diff is committed before `"type": "module"`) and the full gate at the end of each wave. The ROADMAP's five waves are guidance, not a fixed split.
- **D-02 (carried from Phase 25 D-02 / Phase 24 D-120):** No extra machinery.
  - A failing test comes first where a bug is fixed.
  - Each change runs its own tests, and the full gate runs once per wave. Each gate step uses the workflow's one agent.
  - There are no per-commit or per-bump test runs, no test matrices and no revert or redo proofs.
  - Cutting machinery never cuts scope.

### Lint strictness and the SPEC's Claude-set defaults (operator, 2026-12-10)
- **D-03 (OD-23 target):** The lint preset is `strictTypeChecked`. Operator's answer: "strictTypeChecked (Recommended)".
  - typescript-eslint is pinned to an exact version. Its docs say `strict`/`strictTypeChecked` are not stable under semver ("enabled rules and/or their options may change outside of major version updates"), so a caret range would let the Phase 26 baseline drift.
  - AC-14 records this as the operator's OD-23 ruling, for the target only. `noUncheckedIndexedAccess`, type-coverage and the coverage floors stay with Phase 28.
  - Expect `no-unnecessary-condition` to flag deliberate fail-closed guards and the tightened `restrict-template-expressions` to flag numbers and bigints in log and alert templates. Both are counted in the baseline and burned down in Phase 28. A guard clash is handled only by a config-level exception with a written reason (OD-4).
  - **Reversibility:** costly. Phase 28's burn-down to zero is sized and planned against this preset, so changing it later changes the baseline and the Phase 28 target.
- **D-04:** Four of the six "Defaults set by Claude" in the SPEC are now operator rulings. Operator's answer: "Confirm all four (Recommended)".
  1. `dashboard/src` is in lint scope now (Phase 28 SC1 lints `dashboard/` to zero).
  2. `dashboard/tsconfig.json` keeps `moduleResolution: bundler`.
  3. The dashboard is type-checked by the root TS 7 compiler; the dashboard's own `typescript` dependency waits for Phase 29.
  4. The test-count baseline is Vitest 4 at the phase-start commit.
  - The fifth default (OD-23 target) is D-03. The sixth (zero `behavior:` commits) is amended by D-11.
- **D-05 (fact, from NAC-05):** `eslint.config.mjs` today sets `'@typescript-eslint/no-unsafe-argument': 'warn'`. That is a downgrade beyond the recorded exceptions, so the rule returns to the preset's `error`. The D-07 `restrict-plus-operands` entry (`allowNumberAndString: false`) already matches what `strictTypeChecked` sets. It stays as an explicit statement of intent and is not counted as an exception.

### Ctrl+C proof (operator, 2026-12-10)
- **D-06 (AC-46 pass rule):** The proof passes only if the prompt returns after the bot process has exited. A prompt that returns while the bot is still in stage 1 fails the proof, even if the bot exits on its own later. Operator's answer: "No: exit first (Recommended)".
  - Basis (read 2026-12-10 from the npm bundled with Node 26.15.0, npm 11.21.3): `@npmcli/run-script/lib/signal-manager.js` forwards SIGINT and SIGTERM to its child with `proc.kill(signal)`, and `make-spawn-args.js` runs the script through a shell (`cmd.exe` on Windows). On Windows, Node's `kill()` ends the target abruptly. The likely result under `npm start` is that npm ends `cmd.exe` and returns the prompt while the bot, which received the console's Ctrl+C directly, is still in graceful shutdown.
  - Why it matters: closing the window at that point ends the bot in the middle of stage 1.
- **D-07 (fallback):** If `npm start` fails the proof in Git Bash or PowerShell, the documented start command in both shells becomes Node 26's `node.exe` by full path running `src/main.ts`. Operator's answer: "Direct node, both shells (Recommended)".
  - Git Bash: `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/main.ts`.
  - PowerShell: `& "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/main.ts`.
  - The deliberate-buy command changes the same way: `… src/main.ts --deliberate-buy --chain <chain> --token <0x…> --amount <eth>`.
  - The proof is re-run in both shells under that command.
  - `npm start` stays in `package.json` as `node src/main.ts`, so R5 and AC-26 are unchanged, but the docs say not to use it for real runs.
  - This amends SPEC R9, R10, AC-45, AC-48 and AC-51 where they name `npm start` as the one documented command. AC-45's entry is then started the way the documented command starts the bot.
  - If `npm start` passes in both shells, the SPEC stands as written.
  - **Reversibility:** reversible. It is a docs and command change; `package.json` keeps `npm start`.
- **D-08 (Git Bash):** If even direct node fails in Git Bash while PowerShell passes, the executor stops and brings the operator two results. Operator's answer: "Escalate with evidence (Recommended)".
  - The two results are the Git Bash result and the same proof run with `winpty` in front of the command. `winpty` ships at `/usr/bin/winpty` with Git for Windows 2.56.0 on this machine.
  - The operator then chooses `winpty` or PowerShell-only from those results.
- The Ctrl+C runs stay operator-run (SPEC). Each step is a one-line command per shell, including the leftover-node-process check.

### Lint policy beyond src/ (operator, 2026-12-10; part of the OD-4 ruling)
- **D-09:** In `test/`, `scripts/` and `dashboard/src`, an inline `eslint-disable` comment is allowed only with a written reason (`// eslint-disable-next-line <rule> -- <reason>`). Unused directives are reported there as in `src/`. `src/` keeps the SPEC's OD-4 rule: inline config is off. Operator's answer: "Allowed with a reason (Recommended)".
  - The mechanism is `@eslint-community/eslint-plugin-eslint-comments`'s `require-description` rule (a dev-only dependency) if its current release supports ESLint 10 at plan time, checked with `npm view`. Otherwise it is an in-repo check beside the existing `check:*` gates.
  - The 79 existing comments have no reason (test 67, scripts 11, dashboard/src 1). They are left in place and counted in the baseline; Phase 28 gives them reasons or removes them.
  - This is recorded on the OD-4 card and in the Decision Index with the rest of OD-4. NAC-05's list of allowed differences names this rule.
- **D-10:** The 10 plain-JS files in lint scope get only the untyped rules, via typescript-eslint's `disableTypeChecked` for `**/*.{cjs,mjs,js}`. Nine of them are the SAFE-02 rails under `test/rails/`, and one is under `test/realpath/`. Operator's answer: "Untyped rules, recorded (Recommended)".
  - This is a third written config exception beside OD-4 and OD-5. It records the rule set, the files and the reason: typed rules need `allowJs`, which the SPEC leaves to Phase 28.
  - NAC-05's list of allowed differences names it.

### Bugs found mid-phase (operator, 2026-12-10)
- **D-11:** Capital bugs stay D-STOP-THE-LINE as the SPEC says: escalated at once and never fixed inside a toolchain commit. Operator's answer: "Batch at phase end (Recommended)".
  - **During the phase:** for a non-capital bug in `src/`, the executor records a finding with an ID and a committed test that proves the bug, following the project's existing RED-proof convention so the suite stays green. Then it continues: no stop and no grading question.
  - **At phase end:** these findings go to the operator in one batch. For each card the operator rules one of two ways:
    - Fix it now, in its own `behavior(26-findings)` commit that cites the card, test first, landing after the final toolchain wave gate.
    - Assign it to a later phase.
  - After any such fix lands, the gate runs once more.
  - This amends SPEC R12 and AC-56 ("No `behavior:` commit") to: no `behavior:` commit except operator-ruled finding fixes, each on a card, never inside a toolchain commit, and all after the final toolchain gate. The recordings-equal proof of the toolchain change therefore covers only toolchain commits.
  - **Reversibility:** reversible.
- **D-12:** A type fix may show that a test wasn't checking what its name or comments say. Operator's answer: "Fix to intent (Recommended)". Examples from the scout:
  - `test/integration/anti-rug/botWiring.test.ts:388` and `test/integration/pauseFlow.test.ts:656`: "Expected 0 arguments, but got 3".
  - `test/realpath/triage/AUD-TX-037.test.ts:71`: "Type 'true' is not assignable to type 'null'".
  - `test/realpath/triage/AUD-BUY-011.test.ts:116`: the handler now returns `BuyHandlerOutcome`, not `void`.

  The rule:
  - When the intent is clear, the executor corrects the test to check its stated intent, in its own commit separate from toolchain commits.
  - If the corrected test then fails, it is a mid-phase bug: capital goes to D-STOP-THE-LINE, anything else to the D-11 batch.
  - When the intent is unclear, the fix keeps today's runtime behavior exactly and the test is recorded for Phase 28.
  - NAC-02 (no weakened assertion), NAC-06 (no added suppressions or casts) and the Phase 24 assertion-edit-record rule still apply.

### UI safety gate (operator, 2026-12-14, at `/gsd-plan-phase 26`)
- **D-13 [informational]:** The gate blocked planning because the phase goal contains the word "dashboard" (the line that the dashboard must pass the TypeScript 7 type check). Operator's answer: "Plan without UI-SPEC (Recommended)". No dashboard screen is designed or changed in this phase. Same ruling as D-253 and D-632 in Phase 24.

### Rulings from research (operator, 2026-12-14, at `/gsd-plan-phase 26`; evidence in 26-RESEARCH.md "Conflicts with settled items")
- **D-14 (contracts deploy command; amends AC-30 and the contracts/ out-of-scope line):** `contracts/scripts/deploy-honeypot-checker.ts` stops importing `../../src/utils/logger` and creates its own pino logger with the same settings (level from `LOG_LEVEL` or `info`, ISO time, no base fields, the same `module` child field). Operator's answer: "Fix that one file (Recommended)", then "Keep the fix (Recommended)" when asked again with the deploy ban stated (the first question left it out).
  - Why: with `"type": "module"` at the root, the command `cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts <chain>` fails with `ERR_REQUIRE_ESM`, and no CI step would catch it. The contract CI jobs (compile, Slither, Mythril) run only when a PR touches `contracts/`; this phase changes those jobs, and this edit makes them run on its PR (also AC-53).
  - The ban on contract deploys until Phase 30 stands (STATE.md, Phase 25 security gate, AUD-CONTRACTS-007). Nobody runs a deploy to test this change. The places that tell the operator to run the command (`docs/operations/going-live.md`, the `src/preflight.ts` reason strings) get a note that deploys wait for Phase 30. The guide's remark that the deployer imports the root logger is corrected.
  - Nothing else under `contracts/` changes except CI pins in the workflow. `pino` is not a dependency of `contracts/`; it resolves from the root `node_modules` today and still does. The deploy logic is untouched.
  - The command keeps its `npx ts-node` form, so the places that name it go on AC-49's allow-list with this reason.
- **D-15 (TOOL-F1 re-check):** Keep both compilers: TypeScript 7 for the type-check gate, the TypeScript 6 alias for lint and the compiler-API consumers. Operator's answer: "Keep both (Recommended)".
  - Basis: typescript-eslint 8.76.0 still declares `typescript >=4.8.4 <6.1.0`. Its TypeScript 7 support is an opt-in experimental mode that needs the unreleased 7.1.
  - AC-23's removal note names issue #10940 (open). #12518 is closed and points there.
- **D-16 (ethers types; reading of NAC-06):** One `paths` entry in the root tsconfig points the type checker at one set of `ethers` typings for both builds. Operator's answer: "One tsconfig line (Recommended)".
  - It is not a cast or a suppression, and Node ignores it at run time. It carries a comment with the reason and the removal point: Phase 29 (DEPS-05), when the Flashbots library is replaced. No other `paths` entry is covered by this ruling.
- **D-17 (SPEC readings):** Operator's answer: "Record all four (Recommended)".
  1. AC-61: Node older than 22.18 can't open a `.ts` file, so it refuses to start with Node's own error and a non-zero exit, without naming 26.15.0. From 22.18 up to the floor, the bot's own message names 26.15.0.
  2. AC-47: "unedited" means no change to assertions, titles or setup in the two-stage shutdown tests. Their import paths and the two type errors at lines 169-170 may change.
  3. AC-27: test children that load no bot code stay as they are, including `childProbe.cjs` and `ledgerPidReuseProbe.cjs`, which test the CommonJS rail itself. Children that load `src/` or register ts-node become `.ts` files. Every `-r`, `--import` and `--loader` is still refused.
  4. AC-28: the Node version check runs first, then the env loader. No stateful module loads before the lock.
- **D-18 (package versions):** The operator approved these development tool versions on 2026-12-14: "Approve now (Recommended)". vitest and @vitest/coverage-v8 5.1.2, eslint 10.17.0, typescript-eslint 8.76.0, @types/node 26.6.12, @eslint-community/eslint-plugin-eslint-comments 4.8.1, @typescript/typescript6 6.0.2, typescript 7.0.2. Exactly these are installed, with no stop. A different version needs a new approval.
- **D-19 (decision cards; amends AC-14 and the card lines in D-03, D-09 and D-10):** No decision card files for OD-4, OD-5, OD-23 or the D-10 exception. Operator's answer: "Cut the cards (Recommended)". The rulings are recorded as rows in the ROADMAP Operator Decision Index, and as short notes in the SPEC where a ruling changed it. Finding IDs under D-11 are unaffected.
- **Correction to D-05 (fact, measured 2026-12-14):** today's D-07 `restrict-plus-operands` entry does not match `strictTypeChecked`. ESLint replaces a preset's options instead of merging them, so the entry turns four of the preset's checks off. The entry must write out all of the preset's options to meet NAC-05.

### Rulings after the code review (operator, 2026-12-15, from 26-REVIEW.md WR-03 under D-11)
- **D-20 (OD-79; operator, 2026-12-15):** 26-REVIEW WR-03 is fixed now. The bot's operator-facing text stops naming `npm start` as the start command and names the D-07 command instead (Node 26's `node.exe` on `src/main.ts`, docs/operations/going-live.md section 8): the three "BOT STOPPED ... UNMONITORED ... until you restart the bot" Telegram alerts in `src/bot.ts`, the "Refusing to start" messages in `src/guards/directEntry.ts` and `src/bot.ts`, the deliberate-buy usage line in `src/main.ts`, the help text of `scripts/deliberate-buy.ts`, and the src comments that name the start command. Operator's answer: "Fix now (Recommended)". The option they chose said: "Record the finding with a test that fails on today's text, then one behavior(26-findings) commit that changes the alerts, refusals and usage lines (and the matching src comments) to the node.exe start command. Then the full wave gate runs once (about 22 min, few tokens). That run also serves as the phase regression gate, so there's no extra run."
  - Recordings under `test/realpath/recordings/` may change only in a `behavior(26-findings)` commit that cites OD-79, and only where a pinned realpath run shows a difference this change caused. No tracked recording holds the changed text (checked 2026-12-15).

### Claude's Discretion
- Where the two-stage SIGINT/SIGTERM state machine moves so the Ctrl+C entry can load it without `src/bot.ts`. It sits around lines 6674–6830 of the 7,147-line file today. AC-47 bounds the move: verbatim, identical function body, existing handler tests unedited. This moves a function, not a file, so the SPEC's "Phase 26 moves no file" edge dismissal holds. Confirm census site locations are unaffected.
- How `src/main.ts` loads the bot after the lock under ESM, either dynamic `import()` or `require(esm)` through `createRequire`. Lock-before-bot-evaluation (AC-28) and the `observeStart` failure escalation must hold.
- The direct-entry guard mechanism under ESM. Options include `import.meta.main` and an argv comparison; Windows drive-letter casing must not misfire.
- Main-guards for scripts. Today 17 of 33 scripts use `require.main`, and every script must import inertly for the smoke (AC-31, AC-32).
- The gramjs subpath fix form, the count-diff tooling and the lint-baseline format.
- The SHA-pin check. An in-repo `check:*`-style script is suggested so no new third-party action enters CI.
- Whether the `.planning` orchestrator `.js` helpers are renamed `.cjs` or shown ESM-safe.
- Where R13's Node floor runs. It must evaluate before the env loader and the lock under ESM's import hoisting. `scripts/lib/nodeFloor.ts` is the existing check, but `src/` must not import `scripts/`.
- Exact version pins, re-checked with `npm view` at plan time (SPEC TOOL-F1 re-check rule).

### Traceability edits this phase makes
- `26-SPEC.md`:
  - "Defaults set by Claude": D-03 and D-04 turn five of them into operator rulings, and D-11 amends the sixth.
  - R9, R10, AC-45, AC-48, AC-51: D-07's conditional fallback, plus D-06's pass rule under AC-46.
  - R12 and AC-56: D-11.
  - NAC-05: the allowed differences are OD-4 (with D-09's reason rule), OD-5 and D-10.
  - AC-30 and the contracts/ out-of-scope line: D-14. R4 and AC-23: D-15 (issue #10940). NAC-06: D-16. AC-61, AC-47, AC-27 and AC-28: D-17.
- REQUIREMENTS TOOL-F1: D-15.
- ROADMAP Operator Decision Index rows (no card files, D-19):
  - OD-23 target ruled per D-03.
  - OD-4 ruled per the SPEC plus D-09.
  - OD-5 ruled per the SPEC.
  - D-10's exception, named in the OD-4 row.
- STATE.md operating notes and the docs AC-48 lists: the command that results from the Ctrl+C proof, `npm start` or D-07's direct node.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase scope and locked requirements
- `.planning/phases/26-toolchain-esm/26-SPEC.md`: locked requirements; MUST read before planning. Its Background section was measured on `main` at 154e85a8.
- `.planning/ROADMAP.md` §Phase 26: goal, success criteria, wave guidance, conventions (D-NONCE-AUTHORITY-ALL, D-STOP-THE-LINE, D-FORK-REHEARSAL, D-EVIDENCE-BAR, D-ROLLBACK) and the research flag.
- `.planning/ROADMAP.md` §Operator Decision Index: OD-4, OD-5, OD-7, OD-13, OD-23 rows to update.
- `.planning/REQUIREMENTS.md`: TOOL-01..07, CI-04, TOOL-F1 (alias-removal note).

### Prior decisions and precedent
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-CONTEXT.md`: D-01/D-02 process; D-09 dependency-cruiser config behind `check:cycles`; D-10 Node 26 install rule (never `nvm use`); D-13/D-14 precedent for behavior fixes on operator-ruled cards.
- `.planning/audit/decisions/`: where D-11 finding cards go (D-19: no cards for OD-4, OD-5, OD-23 or D-10).
- `.planning/STATE.md` §Operating Notes: start, stop, deliberate-buy and Node 26 path notes that TOOL-07 rewrites.

### Research (milestone)
- `.planning/research/STACK.md`: TS 7 + TS 6 side-by-side layout, type stripping, the ESM conversion table, Vitest 5 notes.
- `.planning/research/PITFALLS.md`: Pitfall 10 (TS 7 vs typescript-eslint and ts-node), Pitfall 12 (ESM interop: gramjs `ERR_UNSUPPORTED_DIR_IMPORT`, dual ethers, `require.main`), M4 (SIGINT under a new runner), the Vitest 5 coverage and `.resolves` notes, path-casing duplicate singletons.

### Operator-facing docs and CI (AC-48, R11)
- `docs/operations/going-live.md`, `docs/operations/anti-rug-rollout.md`, `README.md`, `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`.
- `.github/workflows/test.yml`.

### External sources behind decisions
- npm 11.21.3 (bundled with Node 26.15.0): `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node_modules/npm/node_modules/@npmcli/run-script/lib/signal-manager.js` and `make-spawn-args.js` (D-06).
- typescript-eslint Shared Configs, https://typescript-eslint.io/users/configs: the strict configs are not semver-stable (D-03).
- ESLint configuration files, `linterOptions.noInlineConfig` scoped by `files`: https://eslint.org/docs/latest/use/configure/configuration-files (D-09).

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scripts/lib/nodeFloor.ts`: the existing Node 26 floor, used by 23 scripts. R13's bot floor is the same check for `src/`.
- `src/utils/repoRoot.ts` `findRepoRoot`: finds the root by `package.json` name with no `__dirname` depth. It works from `import.meta.filename`.
- `src/guards/singleton.ts` `registerSingleton`: keyed by `realpathSync.native` of the raw identity. Under ESM the raw identity comes from `import.meta.filename`.
- `test/rails/spawnRailedChild.ts`: the child-spawn gate. Its caller allow-list (`ALLOWED_REQUIRES`) names only ts-node today. The rails themselves load in children through an internal `NODE_OPTIONS --require <rails entry>`.
- The `scripts/check-*.ts` gate pattern: a model for the SHA-pin check, the count diff and possibly D-09's reason check.
- `.dependency-cruiser.cjs`: `check:cycles` with type-only imports counted (AC-39).
- `test/realpath/harness/chain.ts` `installSeams()`: the seam check that AC-41 extends to both ethers copies.

### Established Patterns
- Behavior-neutral commits are proved by byte-equal recordings plus `check:commits`. Only a `behavior:` commit citing a real ID may change a recording.
- Operator-run steps get one-line commands; agents never read `data/` or the real `.env`.
- Node 26.15.0 is run by absolute path.

### Integration Points and facts from the scout (2026-12-10)
- `registerSingleton` is called in 6 modules: `anti-rug/detector.ts`, `anti-rug/registry.ts`, `utils/exitManager.ts`, `utils/nonceAuthority.ts`, `chainStop.ts:33` and `exitEngine.ts:5518`. The SPEC's Background lists the first four; R7 covers every name.
- `src/main.ts`:
  - `require('./bot')` after the lock (~line 308).
  - `require.main === module` (~line 293).
  - `__filename` in `bootRepoRoot`.
  - First import: `./env/loadLegacyLogOrder`.
- `src/bot.ts`:
  - `require('./utils/db')` inside `closeAndExit` on the shutdown path (~line 6979).
  - Its own `require.main === module` refusal (~line 7142), besides the `guards/directEntry.ts` import.
  - Both refusal messages name `npx ts-node`.
- 15 `package.json` scripts and CI's mythril step call ts-node.
- The codebase maps under `.planning/codebase/` are dated 2026-03-19 and stale. The SPEC Background and this scout supersede them.
- A `nodenext` measure on 2026-12-10 (tsc 5.8.3 over `src/`, `test/` and `scripts/`, still `type: commonjs`) found 998 errors:
  - 771 TS2835 (missing extension) and 27 TS1470 (`import.meta`) go away with the `.ts`-specifier conversion and ESM.
  - About 200 remain, mostly in `test/`: TS7006 92, TS2345 24, TS18046 24, TS2339 18.
  - Re-measure after the codemod; the count is noisy before it.
- `test/` already holds 19 `@ts-expect-error`/`@ts-ignore`, 152 `as any` and 507 `as unknown as`. NAC-06 bans adding more; the existing ones stay.
- Of the 78 disables in `test/` and `scripts/`, 44 silence `no-require-imports` and 32 silence `no-explicit-any`.

</code_context>

<specifics>
## Specific Ideas

- The stop command must not lie about state: a returned prompt means the bot has exited (D-06).
- One start command for both shells. If npm can't pass the proof, nothing sits between the console and the bot (D-07).
- Bugs keep getting fixed in this milestone without blurring the toolchain's neutrality proof: findings are recorded during the phase and the operator rules on them in one batch at phase end (D-11).

</specifics>

<deferred>
## Deferred Ideas

None. The discussion stayed within phase scope. The Ctrl+C test at the deliberate-buy prompt is already in the SPEC for Phase 32.

</deferred>

---

*Phase: 26-toolchain-esm*
*Context gathered: 2026-12-10*
