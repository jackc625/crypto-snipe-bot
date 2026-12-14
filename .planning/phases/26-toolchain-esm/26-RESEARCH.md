# Phase 26: Toolchain & ESM - Research

**Researched:** 2026-12-14
**Domain:** TypeScript toolchain migration (Vitest 5, ESLint 10, TypeScript 6/7, Node type stripping) and CommonJS to ES module conversion of a live-money bot
**Confidence:** HIGH for everything measured in the spikes. MEDIUM for the parts only read in docs. Not tested: Linux, a real CI run, the fork suite, and any real Ctrl+C.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Process (carried forward)
- **D-01 (carried from Phase 25 D-01):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's order constraints (for example AC-07: the Vitest 5 count diff is committed before `"type": "module"`) and the full gate at the end of each wave. The ROADMAP's five waves are guidance, not a fixed split.
- **D-02 (carried from Phase 25 D-02 / Phase 24 D-120):** No extra machinery.
  - A failing test comes first where a bug is fixed.
  - Each change runs its own tests, and the full gate runs once per wave. Each gate step uses the workflow's one agent.
  - There are no per-commit or per-bump test runs, no test matrices and no revert or redo proofs.
  - Cutting machinery never cuts scope.

#### Lint strictness and the SPEC's Claude-set defaults (operator, 2026-12-10)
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

#### Ctrl+C proof (operator, 2026-12-10)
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

#### Lint policy beyond src/ (operator, 2026-12-10; part of the OD-4 ruling)
- **D-09:** In `test/`, `scripts/` and `dashboard/src`, an inline `eslint-disable` comment is allowed only with a written reason (`// eslint-disable-next-line <rule> -- <reason>`). Unused directives are reported there as in `src/`. `src/` keeps the SPEC's OD-4 rule: inline config is off. Operator's answer: "Allowed with a reason (Recommended)".
  - The mechanism is `@eslint-community/eslint-plugin-eslint-comments`'s `require-description` rule (a dev-only dependency) if its current release supports ESLint 10 at plan time, checked with `npm view`. Otherwise it is an in-repo check beside the existing `check:*` gates.
  - The 79 existing comments have no reason (test 67, scripts 11, dashboard/src 1). They are left in place and counted in the baseline; Phase 28 gives them reasons or removes them.
  - This is recorded on the OD-4 card and in the Decision Index with the rest of OD-4. NAC-05's list of allowed differences names this rule.
- **D-10:** The 10 plain-JS files in lint scope get only the untyped rules, via typescript-eslint's `disableTypeChecked` for `**/*.{cjs,mjs,js}`. Nine of them are the SAFE-02 rails under `test/rails/`, and one is under `test/realpath/`. Operator's answer: "Untyped rules, recorded (Recommended)".
  - This is a third written config exception beside OD-4 and OD-5. It records the rule set, the files and the reason: typed rules need `allowJs`, which the SPEC leaves to Phase 28.
  - NAC-05's list of allowed differences names it.

#### Bugs found mid-phase (operator, 2026-12-10)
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

#### UI safety gate (operator, 2026-12-14, at `/gsd-plan-phase 26`)
- **D-13 [informational]:** The gate blocked planning because the phase goal contains the word "dashboard" (the line that the dashboard must pass the TypeScript 7 type check). Operator's answer: "Plan without UI-SPEC (Recommended)". No dashboard screen is designed or changed in this phase. Same ruling as D-253 and D-632 in Phase 24.

#### Traceability edits this phase makes
- `26-SPEC.md`:
  - "Defaults set by Claude": D-03 and D-04 turn five of them into operator rulings, and D-11 amends the sixth.
  - R9, R10, AC-45, AC-48, AC-51: D-07's conditional fallback, plus D-06's pass rule under AC-46.
  - R12 and AC-56: D-11.
  - NAC-05: the allowed differences are OD-4 (with D-09's reason rule), OD-5 and D-10.
- ROADMAP Operator Decision Index and `.planning/audit/decisions/` cards:
  - OD-23 target ruled per D-03.
  - OD-4 ruled per the SPEC plus D-09.
  - OD-5 ruled per the SPEC.
  - A card for D-10's exception.
- STATE.md operating notes and the docs AC-48 lists: the command that results from the Ctrl+C proof, `npm start` or D-07's direct node.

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

### Deferred Ideas (OUT OF SCOPE)

None. The discussion stayed within phase scope. The Ctrl+C test at the deliberate-buy prompt is already in the SPEC for Phase 32.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| TOOL-01 | Tests run on Vitest 5 with per-project counts matching the baseline | Measured on CommonJS: 476 files and 2,689 tests on both versions, zero per-file count differences. Four real failures, each with a known cause and fix ("Vitest 5: measured"). |
| TOOL-02 | ESLint 10 + typescript-eslint `strictTypeChecked`, `npm run lint`, OD-4/OD-5 | Working config, exit codes, `--print-config` diff, and a trap: the D-07 rule as written today weakens the preset ("ESLint 10"). |
| TOOL-03 | TS 7 checks root and dashboard; TS 6 alias only for compiler-API consumers | Side-by-side install measured. `npx tsc` can silently be TS 6, so the gate must call TS 7 by path. typescript-eslint status in "TOOL-F1 re-check". |
| TOOL-04 | One `nodenext` tsconfig over `src/`, `test/`, `scripts/` | Working tsconfig. 106 errors remain after the mechanical steps, listed by cause. No file needs excluding. |
| TOOL-05 | ESM, ts-node gone, real-Node import smoke | Converted in a spike. All 35 smoke entries import under real Node and 158 of 158 recordings match. |
| TOOL-06 | One Ctrl+C starts only stage 1 | The state machine closes over nothing in `bot.ts`, so it moves verbatim. The proof itself is operator-run. |
| TOOL-07 | Start command and docs change in the same plan | Full ts-node reference list, plus the `contracts/` command that must stay. |
| CI-04 | SHA-pinned actions, `contents: read`, Node 26 only | Current releases and SHAs, and the extra read scope paths-filter needs. |
</phase_requirements>

## Summary

The ESM conversion works. In a throwaway clone I converted `src/`, `test/`, `scripts/` and the audit tools to ES modules under plain `node`, on Vitest 5.1.2, with no ethers alias, so two ethers copies load as in production. The first full run passed 2,551 of 2,689 tests, and **158 of 158 golden recordings matched byte for byte**, the Flashbots ones included. I read the failure output of every failing file. The causes are mechanical (see "What broke in the spike") and none is a money-path change. The spike was not taken to green.

The ROADMAP's wave order does not work as written. The final tsconfig (`nodenext` + `verbatimModuleSyntax`) reports 8,218 TS1295 errors while the package is still CommonJS, and ts-node cannot run under the TS 6 alias. The TS 6 alias, the final tsconfig, `"type": "module"` and the ts-node removal therefore have to land together. A good deal can land before that on a green tree: Vitest 5, the `.ts`-specifier codemod, the parameter-property rewrite and the type-only imports.

Seven points conflict with settled items or need a reading fixed before planning, with evidence in "Conflicts with settled items". The most important is that `"type": "module"` breaks the contracts deploy command (`cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts`), because that script loads the root `src/utils/logger.ts`. AC-30 says no file in `contracts/` changes, and CI would not catch the break.

**Primary recommendation:** Land Vitest 5 and its count diff first. Then do the CommonJS-safe preparation commits, then one "flip" plan (TS 6 alias, tsconfig, `type: module`, ts-node out, harness, ethers split). Type fixes to zero, lint, the TS 7 gate and CI follow.

### How this was measured

All spikes ran in clones under the session scratchpad on Windows 11, Node 26.15.0 by absolute path, with the inert `test/.env.test` values. The repo's tracked files, `data/` and the real `.env` were not touched or read.

| Measurement | Command (in the clone) | Result |
|---|---|---|
| Vitest 4 baseline | `npx vitest run --project unit --project integration --project realpath --reporter=json` | 476 files, 2,689 tests, 2,686 pass, 3 fail. 11m14s |
| Vitest 5.1.2 on CommonJS | same | 476 files, 2,689 tests, 2,682 pass, 7 fail (the same 3 plus 4 new). 12m32s |
| ESM + Vitest 5 + dual ethers | same | 476 files, 2,689 tests, 2,551 pass, 138 fail. 10m |
| Recordings in that ESM run | `node scripts/check-recordings-compared.ts --run-id <run>` | `match 158, written 0, differs 0, absent 0, error 0` |
| Phase 24 register on TS 5.8.3 | `check.ts --stage phase24` | `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` (29 min on a loaded machine) |
| Phase 24 register after conversion | `node .planning/audit/tools/check.ts --stage phase24` | `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` (11.5 min) |

The 3 baseline failures come from the clone's location. `harnessDbWriteLock` and `harnessRestart` prove that a database path outside the temp folder is refused, and the clone was inside the temp folder. Any copy used in this phase should live outside `%TEMP%`.

## Conflicts with settled items (surface before or during planning)

None of these is worked around here. Each is evidence for the operator or the planner.

1. **AC-30 (contracts files unchanged) against `"type": "module"`.** `contracts/scripts/deploy-honeypot-checker.ts:37` has `import { logger } from '../../src/utils/logger';`. With the root as ESM, a probe script with that import run by `npx ts-node` in `contracts/` fails with `Error [ERR_REQUIRE_ESM]: Must use import to load ES Module: …\src\utils\logger.ts`. `contracts` `npx tsc --noEmit` still exits 0 and `npx hardhat compile` still works, so every CI step stays green. The broken command is the one `src/preflight.ts:595`, `:608` and `docs/operations/going-live.md:388`, `:588` tell the operator to run.
   - Choices: (a) a one-line change in `contracts/` to a local pino logger, which needs AC-30 amended; (b) accept the break until Phase 30 as a recorded finding and change the four places that name the command. **Recommend (a).** It is the smaller risk, and the command stays true.
2. **TOOL-F1: typescript-eslint now has experimental TypeScript 7 support.** The SPEC requires this to go back to the operator. Facts are in "TOOL-F1 re-check". **Recommend keeping the TS 6 alias.**
3. **AC-61 on very old Node.** On Node 24.18 and 24.21 the floor works and names 26.15.0. On 18.20, 20.19 and 22.16, Node itself refuses `src/main.ts` with `ERR_UNKNOWN_FILE_EXTENSION`, exit 1, before any code runs. The bot cannot start, but the message does not name 26.15.0. A `.ts` entry cannot print anything on a Node that cannot read `.ts`. Recommend recording that as how AC-61 is met below Node 22.18.
4. **AC-47 ("existing tests pass unedited").** `test/unit/bot/twoStageSigint.test.ts` must change in two non-assertion ways: its import specifiers gain `.ts`, and lines 169-170 fail to type-check (TS2322 against `NodeJS.SignalsListener[]`). Recommend reading "unedited" as "no assertion, title or setup behavior changed".
5. **AC-28 ("env loader evaluates first") against R13.** CONTEXT says the floor evaluates before the env loader. Two tests pin the env loader as the first statement of `src/main.ts`: `mainEntry.test.ts` (4) and `entryEnvFirst.test.ts` (a). Both need an edit that allows the floor module first and the loader second.
6. **D-05's note on the D-07 rule is only partly right.** The existing option object, placed over `strictTypeChecked`, silently weakens four settings. Details in "ESLint 10".
7. **AC-27 ("only plain `node <file>.ts` children").** Today's children also include four `.cjs` rail probes and a few `node -e` scripts. Recommend: convert the two probes that register ts-node and the `-e` children that load `src/` to `.ts` files; keep `childProbe.cjs` and `ledgerPidReuseProbe.cjs`, which test the CommonJS rail itself; refuse every `-r`, `--import` and `--loader`. Record that reading in the plan.

## Architectural Responsibility Map

There is no web tier work here. The "tiers" are the process boundaries this phase changes.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Node floor, env loader, lock, bot load order | Bot process entry (`src/main.ts`) | — | Only the entry module controls evaluation order |
| Module identity (singletons) | Bot process (`src/guards/`) | Test harness (RED proofs) | State lives in module scope |
| Two-stage shutdown | Bot process (new leaf module) | Ctrl+C test entry | A leaf module lets the test entry load it without `bot.ts` |
| Fake transport on both ethers copies | Test harness (`test/realpath/harness/chain.ts`) | — | Production code must not know about it |
| Child process rails | Test harness (`test/rails/`) | `scripts/` (smoke) | The one sanctioned spawner |
| Type check, lint, smoke, pin check | CI and npm scripts | Local wave gate | Gates, no runtime effect |
| Dashboard type check | Root TS 7 compiler | `dashboard/tsconfig.json` | D-04 item 3 |

## Standard Stack

Versions below were read with `npm view` on 2026-12-14. Re-check at execution (SPEC rule) and pin exactly.

### Core

| Library | Version | Purpose | Notes |
|---------|---------|---------|-------|
| vitest | 5.1.2 (2026-11-25) | Test runner | engines `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0`; peer `vite ^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0`, auto-installed as 8.4.3 [VERIFIED: npm registry] |
| @vitest/coverage-v8 | 5.1.2 | Coverage | peer is exactly `vitest 5.1.2` [VERIFIED: npm registry] |
| eslint | 10.17.0 (2026-12-11) | Lint | engines `^20.19.0 \|\| ^22.13.0 \|\| >=24` [VERIFIED: npm registry] |
| typescript-eslint | 8.76.0 (2026-12-14) | Typed rules | peers `eslint ^8.57.0 \|\| ^9.0.0 \|\| ^10.0.0`, `typescript >=4.8.4 <6.1.0` [VERIFIED: npm registry] |
| typescript (TS 6 alias) | `npm:@typescript/typescript6@6.0.2` | Compiler API | wraps `typescript@^6`; `require('typescript').version` is 6.0.3; binary `tsc6` [VERIFIED: npm registry] |
| TypeScript 7 | `npm:typescript@7.0.2` (2026-07-08) | Type-check gate | `latest` is 7.0.2. 7.1 exists only as `beta`/`rc` tags [VERIFIED: npm registry] |
| @types/node | 26.6.12 (2026-12-10) | Node types | [VERIFIED: npm registry] |

### Supporting

| Library | Version | Purpose | Notes |
|---------|---------|---------|-------|
| @eslint-community/eslint-plugin-eslint-comments | 4.8.1 | D-09 `require-description` | peer includes `^10.0.0`, so D-09's main path applies and the in-repo fallback is not needed [VERIFIED: npm registry] |
| knip | 6.55.0 installed, 6.56.0 current | Unused code | Works as is on the converted tree. No bump needed |
| dependency-cruiser | 18.9.1 (current) | `check:cycles` | Works on TS 6: 126 modules, 454 dependencies, 0 violations |

### The two TypeScript installs

Measured on clean `npm ci` runs in separate folders:

| TS 7 alias name | `npx tsc --version` after a clean `npm ci` | `npm ls` | typescript-estree copies |
|---|---|---|---|
| `@typescript/native` (the name in Microsoft's announcement) | 7.0.2 | exits non-zero: `invalid` | nested duplicates |
| `typescript7` | **6.0.3** | clean, exit 0 | one |

- typescript-estree 8.76.0 declares an optional peer `@typescript/native` with the range `>=7.1.0-dev.20261009.1 || >=7.1.0-beta <7.1.0-dev`. Installing 7.0.2 under that exact name violates it. Upstream issue #13294 describes this, and the fix (#13318) is still open.
- TS 6's inner package (`@typescript/old`) also ships a `tsc` binary, so the two fight over `node_modules/.bin/tsc`. In one tree the winner also changed with install history.

**Use `typescript7` and always call the compiler by path:** `node node_modules/typescript7/bin/tsc`. Never write `npx tsc` or a bare `tsc` at the root. Add a check that the gate's compiler reports major version 7.

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `typescript7` alias | `@typescript/native` | Matches the announcement, but `npm ls` fails and lint loads duplicate parsers |
| TS 6 alias for lint | `projectService: { EXPERIMENTAL_backend: 'tsgo' }` | Needs TS 7.1 (pre-release) and is labelled experimental. Not for this phase |
| `await import('./bot.ts')` | `createRequire(...)('./bot.ts')` | `require(esm)` breaks if any module ever gains top-level await. `import()` has no such limit |

**Installation (in the flip plan):**
```bash
npm install -D -E typescript@npm:@typescript/typescript6@6.0.2 typescript7@npm:typescript@7.0.2 @types/node@26.6.12 eslint@10.17.0 typescript-eslint@8.76.0 @eslint-community/eslint-plugin-eslint-comments@4.8.1 && npm uninstall ts-node
```

**Install results, measured:**
- `npm ci` exits 0 without `--legacy-peer-deps`. `npm install --package-lock-only --strict-peer-deps` reported no conflict either.
- All 162 runtime lockfile entries are unchanged, and `npm audit --omit=dev` reports 0.
- The full `npm audit` shows 1 critical, dev-only: `cross-spawn 7.0.0 - 7.1.0` (Windows command injection). `npm audit fix` clears it without touching a runtime entry. The same entry is in today's lockfile.
- The lockfile contains the Linux binaries for TypeScript 7 and Rolldown. `npm ci` on Linux was not run.
- Change the existing lockfile in place. Do not regenerate it, or runtime packages will move.

### TOOL-F1 re-check (for the operator)

**Does typescript-eslint support TypeScript 7 now? Not as a supported configuration.**
- The released peer range is still `typescript >=4.8.4 <6.1.0` in 8.76.0 and in today's canary.
- Since 8.73 there is an opt-in, documented-as-experimental backend, `projectService.EXPERIMENTAL_backend: 'tsgo'`, that uses the TypeScript 7.1 API. 7.1 is not released: `latest` is 7.0.2 and `rc` is 7.1.1-rc. [CITED: github.com/typescript-eslint/typescript-eslint/pull/12803]
- Issue #12518 is closed as "not planned" and points to #10940, which is open. **AC-23's note should name #10940 as the live tracker.** Its last status comment (2026-09-29) says support is "looking more and more stable". [CITED: github.com/typescript-eslint/typescript-eslint/issues/10940]

The other compiler-API consumers (the AST gates, about 50 tests, the audit tools, dependency-cruiser) would still need TS 6 even if lint moved.

## Package Legitimacy Audit

`gsd-tools query package-legitimacy check --ecosystem npm …`, 2026-12-14. No package has a postinstall script.

| Package | Registry | Latest release | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| vitest | npm | 2026-11-25 | 207M/wk | github.com/vitest-dev/vitest | [SUS] too-new | Flagged; already a dependency |
| @vitest/coverage-v8 | npm | 2026-11-25 | 73M/wk | github.com/vitest-dev/vitest | [SUS] too-new | Flagged; already a dependency |
| eslint | npm | 2026-12-11 | 225M/wk | github.com/eslint/eslint | [SUS] too-new | Flagged; already a dependency |
| typescript-eslint | npm | 2026-12-14 | 128M/wk | github.com/typescript-eslint/typescript-eslint | [SUS] too-new | Flagged; already a dependency |
| @types/node | npm | 2026-12-10 | 737M/wk | github.com/DefinitelyTyped/DefinitelyTyped | [SUS] too-new | Flagged; already a dependency |
| typescript | npm | 2026-07-08 | 487M/wk | github.com/microsoft/TypeScript | [OK] | Approved |
| @typescript/typescript6 | npm | 2026-07-06 | 20M/wk | github.com/microsoft/TypeScript | [OK] | Approved |
| @eslint-community/eslint-plugin-eslint-comments | npm | 2026-09-12 | 5M/wk | github.com/eslint-community/eslint-plugin-eslint-comments | [OK] | Approved (new) |

**Packages removed due to [SLOP] verdict:** none.
**Packages flagged as suspicious [SUS]:** five, each only because its newest release is recent. All five are existing dependencies from known repositories. One `checkpoint:human-verify` covering the version list is enough, together with `npm audit signatures`. typescript-eslint 8.76.0 was published on the day of this research, so check for a same-week follow-up release before pinning.

## Architecture Patterns

### System Architecture Diagram

```
 operator shell
      |  npm start  (or node.exe by full path, D-07)
      v
 node src/main.ts ---- Node < 22.18: ERR_UNKNOWN_FILE_EXTENSION, exit 1
      |
      |  static imports are ALL fetched and linked first, then evaluated in source order
      v
 [1] guards/nodeFloor.ts ---- below 26.15.0: one stderr line, exit 1
      v
 [2] env/loadLegacyLogOrder.ts --> loadEnv.ts --> dotenv   (process.env filled)
      v
 [3] node builtins, ethers (ESM copy), utils/processLock.ts   (opens nothing)
      v
 [4] main.ts body: import.meta.main? -- no --> inert (tests, smoke)
      | yes
      v
 parse args -> take process lock -> legacy-lock and DB-open checks
      |                                   '-- refused: exit 1, bot never loaded
      v
 await import('./bot.ts')  -- rejects --> observeStart -> escalateStartupFailure, exit 1
      |
      |-- [5] guards/directEntry.ts (first import of bot.ts)
      |-- config, logger, db, notifier ... 6 singletons, each registered once
      |-- flashbots.ts --> @flashbots/ethers-provider-bundle --require--> ethers (CommonJS copy)
      v
 startMultiChainBot -> createTwoStageShutdown(...).install()
```

### Recommended file changes (no file moves; Phase 27 owns moves)

```
src/guards/nodeFloor.ts          # new: bot floor 26.15.0, Node built-ins only, runs on import
src/twoStageShutdown.ts          # new: the state machine, verbatim from bot.ts; bot.ts re-exports it
scripts/check-action-pins.ts     # new: CI pin check
scripts/import-smoke.ts          # new: the parent of the real-Node smoke
scripts/vitest-count-diff.ts     # new: per-project, per-file count diff
scripts/lint-report.ts           # new: runs ESLint, prints counts, decides the exit code
test/rails/probes/importProbe.ts # new: one child per smoke entry
test/<...>/ctrlCEntry.ts         # new: the operator's Ctrl+C entry
```

Each new `scripts/*.ts` must also be classified in `test/unit/env/entryEnvFirst.test.ts` (its rule (c) fails on an unlisted script) and is itself a smoke entry.

### Pattern 1: the boot entry

`import './x.ts'` lines evaluate in source order, so a side-effect module placed first runs first. A call written between imports does not, because imports are hoisted.

```typescript
// src/main.ts (measured in the spike)
import './guards/nodeFloor.ts';
import './env/loadLegacyLogOrder.ts';
// ... builtins, ethers, processLock ...

if (import.meta.main) {
    try {
        // ... unchanged argument parsing ...
        runMain({
            // ...
            startBot: async () => {
                const bot = await import('./bot.ts');
                return bot.startMultiChainBot(deliberateBuy ? { deliberateBuy } : {});
            },
        });
    } catch (err) { /* unchanged */ }
}
```

Evaluation order, observed by prefixing each `src/` module through `module.registerHooks`:
`src/guards/nodeFloor.ts`, `src/env/loadEnv.ts`, `src/env/loadLegacyLogOrder.ts`, `src/utils/processLock.ts`, `src/main.ts`. No config, db, logger, notifier or bot.

`runMain` still calls `startBot` synchronously right after the lock. A failed import becomes a rejection that `observeStart` already turns into `escalateStartupFailure` and exit 1 (NAC-09 holds).

**Node floor:** compare major, minor and patch, and treat an unreadable or pre-release version as below the floor. Export the pure function for the below/at/above test. `src/` cannot import `scripts/lib/nodeFloor.ts`, and that one checks the major only (`export const NODE_FLOOR_MAJOR = 26;` [VERIFIED: scripts/lib/nodeFloor.ts:22]). Add a test that pins the new constant to `.nvmrc`.

### Pattern 2: direct-entry refusal

Inside `guards/directEntry.ts`, `import.meta.main` is about the guard module itself, so it cannot answer "was bot.ts started directly". Compare `process.argv[1]` with the path of `bot.ts`, through the existing `canonical()` (real path, lower-cased on Windows):

```typescript
if (isDirectEntry(entryFile, process.argv[1])) { /* refuse */ }
refuseIfDirectEntry(path.join(import.meta.dirname, '..', 'bot.ts'));
```

Measured: `node src/bot.ts` prints the refusal and exits 1. The second guard at the bottom of `bot.ts` becomes `if (import.meta.main)`.

`import.meta.main` was true for `Sub/m.ts`, `sub/M.ts`, a lower-case `c:\` path and a lower-case PowerShell working directory. It is safe for `main.ts` and the scripts. It does not exist before Node 24.2, which is one more reason the floor runs first.

### Pattern 3: module identity

`registerSingleton(name, import.meta.filename, EPOCH)` works unchanged. Measured under plain Node 26:
- `import('…/nonceAuthority.ts?again=1')` throws `SINGLETON_DUPLICATE`.
- `import('…/NonceAuthority.ts')` (casing alias) throws `SINGLETON_DUPLICATE`. Node really does load a second copy for a casing alias, so the guard is needed.
- Importing `main.ts` and then `bot.ts` registers exactly six names, once each: nonceAuthority, chainStop, exitManager, antiRugRegistry, exitEngine, antiRugDetector. The registry is readable at `globalThis[Symbol.for('crypto-snipe-bot.singletonRegistry')]`, which is how AC-36 can be asserted.

### Pattern 4: two ethers copies in tests

Production under ESM: bot code gets `ethers/lib.esm`, and the Flashbots library `require`s `ethers/lib.commonjs`. Measured with real packages: `FlashbotsBundleProvider.create` and `signBundle` accept an ESM `Wallet` and provider, and ESM `isError` recognises an error made by the CommonJS copy (it compares `code`).

What `installSeams()` must do:
1. Assert there are two copies. Today it asserts there is one.
2. Register the fake `getUrl` on `FetchRequest` of **both** copies and check each.
3. WebSocket: swap `WebSocket` on the CommonJS `ws` module, and probe with the function form, as production does.

```typescript
const live = createRequire(req.resolve('ethers'))('ws') as { WebSocket: new (u: string) => never };
const probe = new ethers.WebSocketProvider(() => new live.WebSocket('ws://127.0.0.1:1'), 1);
```

The string form `new WebSocketProvider('ws://…')` cannot be faked under ESM: ethers' ESM build imports `WebSocket` from `ws/wrapper.mjs`, and an ES module binding cannot be swapped. `src/` has exactly one construction site and it uses the function form [VERIFIED: src/utils/provider.ts:284-286]:

```
    build(): WebSocketProvider {
        return new ethers.WebSocketProvider(() => {
            const ws = new (wsModule().WebSocket)(this.url);
```

Three test sites use the string form and must change: `test/realpath/harness/chain.ts:293`, `test/realpath/harness.test.ts:468` and `:763`. `wsSubscribeChild.ts:45` connects to a loopback server and can stay. Consider a small gate that refuses a string-form `WebSocketProvider` in `src/`, since the harness would miss it.

The bot passes its own ESM `FetchRequest` as the relay connection, so relay calls go through the ESM copy's hook (measured: ESM hook 1 hit, CommonJS hook 0). The CommonJS hook is a safety net, and its check must test registration, not traffic.

### Pattern 5: the two-stage shutdown move

`createTwoStageShutdown` uses only its options, `setTimeout` and `process` [VERIFIED: src/bot.ts:6700-6820]. Move lines 6673-6820 to `src/twoStageShutdown.ts`: the comment block, the interface `ShutdownLog`, the exported `ShutdownBegin`, `TwoStageShutdownOptions` and `TwoStageShutdown`, and the function. `bot.ts` imports what it uses and re-exports the function and types, the pattern it already uses for `makeExitWatchdog`.

- Tests that reference it: `test/unit/bot/twoStageSigint.test.ts` (imports it from `bot`) and `test/realpath/ordering/boot.test.ts`.
- The census is not affected. Exceptions are keyed by file, enclosing function and call, not by line, and the moved code signs nothing.
- `scripts/red-proof-conversions.ts` has text-replacement rows against `src/bot.ts`. They are historical tools, not run by CI.
- `runShutdownCleanup`, `createBootShutdown` and the rest stay in `bot.ts`. They close over the bot's state.

**Ctrl+C entry:** install the real handler with `graceMs` 8000, a logger that writes synchronously to stdout, and a cleanup that waits about 2 seconds and then calls `process.exit(0)`. Keep the event loop alive with a timer, and print the PID for the leftover-process check. Start it through an npm script of the same form as `start`.

### Pattern 6: smoke and scripts

Of 33 scripts, 17 have a `require.main` guard and one is a Vitest config module. The other 15 act on import. Two matter most:
- **`scripts/recover-sell-ladys.ts` sells on mainnet when imported.** It ends with a bare `main().catch(...)` [VERIFIED: scripts/recover-sell-ladys.ts:93-96]. In the spike, importing it ran the sell code against the dead test URL and printed `SELL FAILED: connect ECONNREFUSED 127.0.0.1:1`. Its guard must land before any smoke script exists, and the smoke must use the inert env regardless.
- `pause.ts` and `resume.ts` call the dashboard API when imported.

After guarding them all, 35 of 35 entries (2 in `src/`, 33 in `scripts/`) imported and exited by themselves. `src/bot.ts` was the slowest at 4.1 s. Importing `main.ts` and `bot.ts` made 0 `listen` and 0 `connect` calls.

Smoke design:
- Importing `src/bot.ts` opens the database and refuses a missing one (`DB_REFUSED_MISSING`). Create one seed with `scripts/db-init.ts` in a temp folder, and copy it per entry.
- Run each entry through `spawnRailedChild` with a fixed `importProbe.ts <entry>` and `envOverrides: { DB_PATH }`. The rails then block `data/`, `.env` and non-loopback network, and loading them needs no flag in any npm script.
- In the probe, count `net.Server.prototype.listen` and `net.Socket.prototype.connect`, check the lock folder is unchanged, then let the process exit by itself. A parent timeout is a failure.
- `scripts/vitest.in-memory-mutant.config.ts` is a `scripts/*.ts` file, so it is an entry too.

### Anti-Patterns to Avoid

- **A call between imports to run "first".** 33 places do this today with `assertNodeFloor(...)`: 22 scripts and 11 audit tools. Under ESM every import runs before the call, so an old Node is refused only after better-sqlite3 and the repo modules have loaded. `dbUpgradeNodeFloor.test.ts` checks exactly this and will fail. Use a side-effect module as the first import. It can read the tool name from `process.argv[1]` and the refusal code and exit code from a small table, which keeps the refusal line identical.
- **Patching `fs` or `net` and expecting `import * as fs` to see it.** Call `syncBuiltinESMExports()` after patching and after restoring. `core.cjs` already does. The census self-test `flag7-never-opens-env-or-data` does not, and fails under ESM.
- **`require()` left in a file that real Node runs.** Vitest still provides `require` and `__dirname` in test files, so only the real-Node children and the smoke reveal a leftover.
- **Reaching zero type errors with `as unknown as`** (NAC-06).

## The conversion, step by step

### `.ts` specifiers

Use an AST position-based codemod: parse each file, replace only the text inside the specifier's quotes, change nothing else. The spike's version edited 659 of 749 files:

| Form | Count |
|---|---|
| static `import` / `export … from` | 2,320 value, 143 type-only |
| `import()` | 766 |
| `typeof import('…')` | 156 |
| `vi.mock` / `vi.doMock` / `vi.doUnmock` / `vi.unmock` / `vi.importActual` | 365 / 183 / 37 / 1 / 35 |
| `require('…')` | 36 |

By hand:
- The six `?realpath-second-copy` imports in `test/realpath/ordering/identity.test.ts`.
- `load('…')` calls in `notifierProdPathProbe.ts`, and `require.resolve` in `buyKillChild.ts` and `deliberateLauncherEntry.ts`.
- Specifiers built inside strings, such as `childScript` in `AUD-DB-007.test.ts` and `dbGuards.test.ts:197-198`.
- Leave the deliberately broken fixtures in `test/fixtures/viMockGate/` alone.
- Run the codemod on Windows or with a case-insensitive match. `singleton.test.ts` imports casing aliases that do not exist on a case-sensitive disk.

Scope beyond the obvious:
- **`.planning/audit/tools/*.ts` (14 files) must be converted too.** Their nearest `package.json` is the root one, so they become ESM. They are mostly outside the root type check, so missing `type` keywords there only show at run time. In the spike `check.ts` failed first with `does not provide an export named 'Io'`.
- **Five import lines in `dashboard/src/lib/`** (`antiRugSurfaces.ts`, `dryRunRows.ts`, `pauseState.ts` twice, `positionRows.ts`), because root tests import those files. `dashboard/tsconfig.json` then needs `"allowImportingTsExtensions": true`. `vite build` still works.

Effects, measured:
- **vi.mock:** `check-vi-mock-paths` reports 654 calls in 616 files, 0 violations, before and after.
- **Phase 24 proof hashes:** all 457 `fixedBug` calls hash the same under TS 5.8.3 and 6.0.3, and the same before and after the codemod. Line numbers also stay the same.
- **Recordings:** 158 of 158 match.
- **Census:** same 17 sites, but the tool needs a fix (below).
- **AST gates that compare specifier text:** `forkHarnessGuards.test.ts` reported 17 false problems because it expects `…/realMainnetGate` without an extension.

### Syntax Node cannot strip

STACK.md says only two test files are affected. That is out of date. Measured with `erasableSyntaxOnly`: 35 errors.
- **17 constructors with parameter properties.** In `src/`: `bot.ts` (`BuySkipError`), `exitEngine.ts` (`ExitPreemptedByAntiRug`, `ExitAttemptRecorder`), `utils/exitAbort.ts`, `mevStrategies/reconciliation.ts` and `mevStrategies/types.ts`. Also three scripts and four test files.
- **One `import fsModule = require('fs')`** in `scripts/check-signing-census.ts:170`.

Rewrite each as a field plus an assignment after `super()`. Put the new fields **first** in the class body, in parameter order, which is where TypeScript emits them today. Property order can show up in a logged error.

Type-only names imported as values also crash at run time. The TypeScript 6 language service fix `convertToTypeOnlyImport` handled all 19 in the root program, and the rest in the audit tools.

### CommonJS constructs

| Today | ESM form |
|---|---|
| `__filename`, `__dirname` | `import.meta.filename`, `import.meta.dirname` |
| `require.main === module` | `import.meta.main` |
| `createRequire(__filename)` in `provider.ts` | `createRequire(import.meta.filename)` |
| `telegram/sessions`, `telegram/events` | `telegram/sessions/index.js`, `telegram/events/index.js` (types and runtime both resolve) |
| `require('./utils/db')` in `closeAndExit` | add `closeDb` to the static import from `./utils/db.ts` |
| lazy `require('../src/…')` in `preflight.ts` and others | `await import('…')`, which keeps the staged order |

Change the matching `vi.mock('telegram/sessions')` and `vi.mock('telegram/events')` in `test/realpath/harness/setup.ts` and `test/unit/telegramListener.test.ts` in the same commit. A mock that stops matching would load the real Telegram client.

**`closeDb` changes what tests can see.** Today the shutdown cleanup stops at its `require` inside a Vitest worker, and tests pin that limit on purpose. With a static import the cleanup finishes, and five files fail with "TEST-ENVIRONMENT LIMIT LIFTED … assert shutdown.complete and exit(0)": `ordering/boot.test.ts`, `wsOwner.test.ts`, `AUD-API-002`, `AUD-BUY-008` and `AUD-BUY-042`. The shared helper is `AUD-API-002-restart.ts`. Their own message says what to assert. This strengthens them, and AC-06 wants it recorded. Do not use `createRequire` here: under Vitest it would load a second, real copy of `db.ts`.

### Flashbots types

Under `nodenext`, `flashbots.ts` gets three errors (lines 215, 480, 550): the ESM `JsonRpcProvider` and `Wallet` types are not assignable to the CommonJS ones, because ethers' classes have `#private` members. Two test files have the same error. NAC-06 rules out casts.

**Recommend one `paths` entry in the root tsconfig.** It points the type checker at one set of typings. Node ignores `paths`, so runtime is unchanged. It cleared all five on both TS 6 and TS 7. It is neither a cast nor a suppression, but it does tell the compiler the two copies are the same type, so give it a comment pointing to DEPS-05 (Phase 29), which removes the second copy.

### tsconfig

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "strict": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["node"],
    "paths": { "ethers": ["./node_modules/ethers/lib.esm/index.d.ts"] }
  },
  "include": ["src", "test", "scripts", "vitest.config.ts"]
}
```

The spike used target and lib ES2024. ES2022 is today's target, and `ethersV6ToolboxConfig.test.ts` pins it, so keep it and re-measure.

- All 748 tracked `.ts` files under the three folders are in the program. **The AC-16 exclusion list can be empty.**
- With `noEmit`, `npm run build` produces nothing. Replace `build` with a `typecheck` script and update the docs that describe `dist/`.
- `module`, `paths` and `noEmit` are also read by the census, `antiRugReason.test.ts`, `tsconfigCasing.test.ts` and dependency-cruiser.

### The 106 remaining type errors

TS 7.0.2 and TS 6.0.3 agree on all 106 locations (three have a different code). By cause:

| Cause | Count | Where | Likely fix |
|---|---|---|---|
| A bare number passed where `PositionRef` is expected | 23 | `exitInclusionLadder`, `exitTrigger`, `antiRugBounded`, `exitEngineSell` | Pass `{ kind: 'trade', tradeId }`. Check each under D-12: the test may be exercising an input production never sends |
| `routerAddress` read on a V2-or-V3 DEX | 17 | realpath tests | Narrow once in a shared helper |
| `a.message` is `unknown` | about 17 | `AUD-TX-002` and others | Type `message` on the harness's alert entry (`recordedAlerts()`), one place |
| `unknown[]` as a contract ABI | 8 | two fork tests | Type the artifact loader |
| Object conversions TS rejects | 11 | `safetyBank/*`, `detectorRegistry` | Complete typed builders |
| Casing-alias imports (TS1149) | 6 | `singleton.test.ts` | Build the alias specifier at run time |
| Everything else | about 24 | including the D-12 examples and 2 in `vitest.in-memory-mutant.config.ts` | One by one |

Only 6 errors on 4 lines sit inside a `fixedBug` call: `AUD-TX-002.test.ts:856` and `:1757`, `AUD-ANTIRUG-038.test.ts:156`, `AUD-TX-037.test.ts:71`. All can be fixed outside the proof text, so no assertion-edit record should be needed. If one were, `set-triage.ts` accepts only the reviewer labels `wave-A`..`wave-D` and `W1`..`W4`.

`AUD-TX-037` is not a D-12 case. The variable is assigned inside a callback, so the compiler narrows it to `null`. The test checks what it says.

### What broke in the spike

| Group | Tests | Fix |
|---|---|---|
| A fixture runs a CLI by `require()` and expects `main()` to start on load | dbUpgrade, dbUpgradeNodeFloor, pauseCli, secretRedaction, preflightKeys, `AUD-DB-010/034/043`, `AUD-SCRIPTS-016/020`, `AUD-TESTI-039`, launcher tests `AUD-BUY-001` and `AUD-SCRIPTS-004` | Scripts export their `main`; the fixtures call it. Seven fixture sites |
| A fixture lists loaded modules from `require.cache`, which ESM does not fill | preflightCli, mainEntry, dbUpgrade, preflightKeys | Record with `module.registerHooks({ load })`, registered before the dynamic import |
| The shutdown limit is lifted | five files above | Assert `shutdown.complete` and exit 0 |
| Tests pin old tool facts | `ethersV6ToolboxConfig` (eslint 9, tsconfig.bot.json), `tsconfigCasing` | Update to the new facts |
| Specifier-matching AST gate | `forkHarnessGuards` | Accept the `.ts` form |
| Floor module first | `mainEntry` (4), `entryEnvFirst` (a) | See conflict 5 |
| String-form WebSocket | `harness.test.ts` | Pattern 4 |
| Duplicate-load probe | `singleton.test.ts`, 12 cases | Below |
| Vitest 5 itself | 4 tests | Next section |

Smaller ones: `dbTripwireSetup` and `dotenvSrcSkip` (probes still naming old paths), `realpathMockGate` (its self-test expected a bare `ethers` mock to be "unresolved"; with the alias gone it is correctly "forbidden"), and `recordingsComparedGate` (its self-test compiles the serializer to CommonJS through `node:module` internals).

`duplicateLoadProbe.cjs` needs a redesign as a `.ts` probe:
- The junction mode patches `Module._resolveFilename`, which ESM does not call. Use a `registerHooks` resolve hook.
- The `cache` mode deletes a `require.cache` entry. Under ESM that does not re-evaluate the module, so nothing is duplicated and nothing throws. The real ESM equivalent is a `?query` re-import, which the guard does refuse. Keep one test per guarded module and record the title change (NAC-01).

## Vitest 5: measured

**Counts:** identical. Unit 137 files / 1,331 tests, integration 37 / 287, realpath 302 / 1,071, and no file differs by even one. The rail ledger recorded all three projects, as on Vitest 4.

**Titles:** 50 changed in three files (`singleton.test.ts` 42, `identity.test.ts` 6, `sameBlock.test.ts` 2), because `$name` placeholders are no longer quoted and are cut at 40 characters. Match on file and count, and list these as explained.

**Four tests changed outcome:**

| Test | Cause | Fix (verified) |
|---|---|---|
| `partialSellDecoupled.test.ts` (first test), `pollTelemetry.test.ts` (first test) | They fake `performance.now()` with a fixed sequence, then `await import()` the engine. Vitest 5 calls `performance.now()` while importing and uses up the first value | Import the module before installing the spy. No assertion changes |
| `rails/vitestEnvFile.test.ts` (2 cases) | Inline projects now inherit the root config by default, so the control project picked up `envDir: false` | Give the control project `extends: false` |

These pass on Vitest 4 too, so they can land with the bump. Neither is a money-path change.

**Breaking changes that matter here** [CITED: vitest.dev/guide/migration]: nested `vi.mock` throws and unawaited `.resolves`/`.rejects` fail (no test here tripped either), `clearMocks` defaults to true (projects already set `mockReset: true`), and JSON reports go to a `.vitest` folder unless `outputFile` is set (every script here sets it). Add `.vitest/` to `.gitignore`.

**Fork count:** `npx vitest list --project fork --static-parse --json` lists cases without running them or starting Hardhat. It finds **56** call sites. `describe.each` and per-fixture loops expand at run time (`antiRugDetector` over 5 modes, `honeypotChecker` over 4, `realLaunchReplay` over 3 fixture files), so the count tool must expand those. The operator's last fork run executed 65 passed plus 1 labelled skip, which is the number to reconcile to. The fork suite was not run here.

## ESLint 10

```javascript
// eslint.config.mjs (ran in the spike)
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import comments from '@eslint-community/eslint-plugin-eslint-comments';

export default defineConfig(
    { ignores: ['**/node_modules/', 'dist/', 'contracts/', 'coverage/', 'data/', 'dashboard/dist/', '.planning/'] },
    {
        files: ['src/**/*.ts', 'test/**/*.{ts,cjs,mjs,js}', 'scripts/**/*.{ts,cjs,mjs,js}', 'dashboard/src/**/*.{ts,tsx}'],
        extends: [tseslint.configs.strictTypeChecked],
        languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
        linterOptions: { reportUnusedDisableDirectives: 'error' },
        rules: {
            // D-07. All five preset options are written out: see the note below.
            '@typescript-eslint/restrict-plus-operands': ['error', {
                allowAny: false, allowBoolean: false, allowNullish: false,
                allowNumberAndString: false, allowRegExp: false, skipCompoundAssignments: false,
            }],
            '@typescript-eslint/require-await': 'off', // OD-5: async marks the rejection channel
        },
    },
    { files: ['src/**/*.ts'], linterOptions: { noInlineConfig: true } }, // OD-4
    {
        files: ['test/**/*.{ts,cjs,mjs,js}', 'scripts/**/*.{ts,cjs,mjs,js}', 'dashboard/src/**/*.{ts,tsx}'],
        plugins: { '@eslint-community/eslint-comments': comments },
        rules: { '@eslint-community/eslint-comments/require-description': 'error' }, // D-09
    },
    { files: ['**/*.{cjs,mjs,js}'], extends: [tseslint.configs.disableTypeChecked] }, // D-10
);
```

**The D-07 trap.** Today's rule [VERIFIED: eslint.config.mjs:14-20] is:

```
            '@typescript-eslint/restrict-plus-operands': [
                'error',
                {
                    allowNumberAndString: false,
                    skipCompoundAssignments: false,
                },
            ],
```

ESLint replaces a preset's options, it does not merge them. The rule's own defaults for `allowAny`, `allowBoolean`, `allowNullish` and `allowRegExp` are `true`, so this entry over `strictTypeChecked` turns four checks off. Verified with `'a' + (string | null)`, `'a' + boolean` and `'a' + undefined`: 3 errors with the full options, 0 with today's entry. That would break NAC-05.

**NAC-05 check:** compare `--print-config` of the real config against `--print-config` of a preset-only config for the same file. Comparing with the raw preset object gives false differences, because ESLint fills in default options. Measured differences:
- `src/`: `require-await`, and the extra `skipCompoundAssignments: false` (its default, so no effect).
- `test/`, `scripts/`, `dashboard/src`: those plus `require-description`.
- `.cjs`: the typed rules off (D-10).

**Baseline size in the spike** (run time 2 minutes): dashboard/src 51 files / 876 errors, scripts 35 / 1,920, src 91 / 916 errors and 4 warnings, test 634 / 5,125. Zero parse errors. Top rules: `restrict-template-expressions` 1,741, `no-non-null-assertion` 1,362, `no-unsafe-member-access` 1,270, `no-unsafe-assignment` 668, `no-unnecessary-condition` 621. These are estimates. Measure the committed baseline on the final tree.

**Behaviors to plan around:**
- Each of the four inline disables in `src/` is reported as a warning: `'// eslint-disable-next-line …' has no effect because you have 'noInlineConfig' setting in your config.` That satisfies AC-10. The disables stay for Phase 28.
- Exit codes: violations 1, missing file or bad config 2. **A parse error exits 1, and files no config block matches exit 0.** AC-09 and AC-13 therefore need a wrapper that reads the JSON report: fail on ESLint exit 2, on any `fatalErrorCount`, or on zero files in any of the four folders; otherwise print counts and exit 0.
- One disable comment in `dashboard/src` names `react-hooks/exhaustive-deps`, a plugin that is not installed, and is reported as such. Leave it in the baseline.

## Compiler-API consumers on TS 6

- Proof hashes survive (above), and `check.ts` behaves the same on both versions.
- `import * as ts from 'typescript'` in 55 files still works under ESM with named access.
- **The signing census must filter its file list.** It takes its root files from `tsconfig.json` [VERIFIED: scripts/check-signing-census.ts:362-364 reads `ts.parseJsonConfigFileContent`]. With `test/` now included, calls from tests confuse the lock analysis: 8 sites become `unknown` and the gate fails. Keeping only `src/` and `scripts/` files restored the exact baseline line: `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17`. This keeps the old scope, so it does not weaken the gate. Keep its check that every source file is covered.
- `scriptsStatic.ts` and the census self-test fixtures still use `moduleResolution: 'node'` inside their own programs. They worked on TS 6. They must not be moved to TS 7.

## Dashboard on TS 7

One error: `dashboard/src/main.tsx(3,8): error TS2882: Cannot find module or type declarations for side-effect import of './index.css'`. TS 6 and 7 check side-effect imports by default. Adding `dashboard/src/vite-env.d.ts` with `/// <reference types="vite/client" />` fixes it (exit 0), and `vite build` still passes. The check needs `npm ci --prefix dashboard` first, as CI does today. `npx tsc` inside `dashboard/` is its own 5.9.3.

## CI

| Action | Today | Pin to | Commit |
|---|---|---|---|
| actions/checkout | `@v4` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-node | `@v4` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| actions/setup-python | `@v5` | v7.1.0 | `6d4fd22b20465ccc0f7354476588e8df7c9ca0e0` |
| dorny/paths-filter | `@v3` | v4.0.3 | `ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d` |

Read through the GitHub API on 2026-12-14. All four tags are lightweight, so the tag's object is the commit. Re-read at pin time (AC-52). Their breaking changes (Node 24 runtime, credentials in a separate file, no fork checkout under `pull_request_target`) do not affect this workflow. [CITED: each action's release notes]

**Permissions.** On a pull request, paths-filter lists changed files through the REST API and documents `pull-requests: read` as required [CITED: github.com/dorny/paths-filter README]. With only a top-level `contents: read` that call is expected to fail. A job-level `permissions` block replaces the top-level one, so name both:

```yaml
permissions:
  contents: read
jobs:
  detect-contract-changes:
    permissions:
      contents: read       # actions/checkout
      pull-requests: read  # dorny/paths-filter lists the PR's files through the API
```

AC-53 needs a real PR that touches `contracts/**`. The phase's own PR does, if conflict 1 is resolved with the one-line change. Otherwise it needs another way.

**Pin check:** an in-repo `scripts/check-action-pins.ts` that reads every file in `.github/workflows/` and requires `uses: owner/repo@<40 hex> # vX.Y.Z`. Fail on an empty scan. It stays offline, so the tag-to-SHA match is a step at pin time, not a CI call.

**Steps that change:** the two root `tsc` steps become TS 7 by path (root, dashboard) plus `tsc6` for AC-22; the mythril gate becomes `node scripts/check-mythril-report.ts`; add the smoke, the pin check and the lint report. That gate script imports only `fs`, so the mythril job's root `npm ci` (there for ts-node) can go too.

**CI runs only on a push or PR to `main`,** so nothing here is proven until the phase's PR.

## Order constraints

What was measured about intermediate states:

| State | Works? |
|---|---|
| Vitest 5 on CommonJS | Yes |
| `.ts` specifiers on CommonJS with ts-node and TS 5.8.3 | Yes, if `tsconfig.json` gains `allowImportingTsExtensions` and `noEmit`. Without them ts-node fails with TS5097 |
| TS 6 alias with ts-node | Only `--transpile-only`. Type-checked ts-node fails with TS5107 and TS5011 |
| Final tsconfig while `"type": "commonjs"` | No: 8,218 TS1295 and 1,133 TS1287 errors |
| Plain `node file.ts` while `"type": "commonjs"` | No: `SyntaxError: Cannot use import statement outside a module`. So the runner change and `"type": "module"` cannot be split |

A sequence that keeps the tree green:

1. **Vitest 5** with its test fixes, then the committed count diff (AC-07).
2. **Preparation on CommonJS,** in any order: `.ts` codemod; parameter properties; type-only imports; inert guards and exported `main` in scripts (`recover-sell-ladys.ts` first); the two-stage move; `closeDb` static import with its test updates; the contracts logger change, if ruled.
3. **The flip, one plan:** `"type": "module"`, `import.meta.*`, the tsconfig and the deletion of the other two, the TS 6 alias and `typescript7`, ts-node out of `package.json`, every npm script and CI's mythril step, `spawnRailedChild` and its callers, the probes, the bot and script floors, the audit tools and `.planning` helpers, the ethers alias removal with `installSeams` and `check-realpath-mocks`, the census filter, the Telegram mocks. **Docs, STATE and the start command belong in this plan too** (AC-48). `npm test` is red part-way through, so it is one commit or a short unbroken run of commits with the gate at the end.
4. **Type fixes to zero,** then the TS 7 and TS 6 gates. Until then no root type check is green, so do not leave a gap here.
5. **Smoke, identity and Ctrl+C proofs.** If `npm start` fails the Ctrl+C proof, D-07 changes the docs again, so run the proof before the docs are called final.
6. **ESLint 10,** its baseline and cards. ESLint 10 and typescript-eslint 8.76 also accept TS 5.8.3, so the config could land earlier, but the baseline should be measured after steps 3 and 4.
7. **CI pins and new steps,** then the final gate and the operator's fork run.

Step 2 is optional as separate commits. It is worth it because it takes most of the 700-file diff out of the flip.

The Phase 25 gate script (`25-…/gate/wave-gate.sh`) calls ts-node and `tsconfig.bot.json`, and defaults to Node 22.16. Phase 26 needs its own copy with plain `node`.

## Runtime State Inventory

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | None. No database row, recording or ledger entry stores a runner name or module path. Recordings matched 158 of 158 | None |
| Live service config | None found in the repo. CI is the only service and its config is in git. Branch-protection required checks live in GitHub settings and were not read: renaming a CI job could orphan a required check | Keep the existing job names |
| OS-registered state | None referenced in the repo. The bot is started by hand. Process locks in `C:\ProgramData\crypto-snipe-bot\locks` are keyed by wallet, not by runner | None |
| Secrets and env vars | None renamed. Plain `node` does not read `.env` by itself, and the loader still does | None |
| Build artifacts | `dist/` (git-ignored) holds old CommonJS output from `npm run build`; `node_modules` still has ts-node until `npm ci`. A saved shell history or note with `npx ts-node src/main.ts` would try to download ts-node from the registry once it is gone | Delete `dist/`; run `npm ci`; the docs sweep covers notes |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Finding specifiers | Regex over source | TypeScript AST positions | 766 dynamic imports, type queries and strings that look like imports |
| Type-only imports | Manual edits | Language service `convertToTypeOnlyImport` | Correct inline `type` placement |
| "Is this the entry file" in an entry | `import.meta.url === pathToFileURL(argv[1])` | `import.meta.main` | Built in on Node 26 |
| Listing loaded ES modules | Reading `require.cache` | `module.registerHooks` | ESM does not fill the cache. Release candidate in Node 26, and its older sibling `module.register` is deprecated [CITED: nodejs.org/docs/latest-v26.x/api/module.html] |
| Counting fork cases | A new parser | `vitest list --static-parse --json` plus expansion of `each` and loops | No code runs |
| Inline-disable reasons | An in-repo check | `require-description` | Supports ESLint 10 |

## Common Pitfalls

### Pitfall 1: `npx tsc` is not TypeScript 7
**What goes wrong:** the gate passes on TS 6 and nobody notices.
**Why it happens:** both packages ship a `tsc` binary.
**How to avoid:** call it by path and assert the major version.
**Warning signs:** `npx tsc --version` prints 6.0.3.

### Pitfall 2: a smoke that trades
**What goes wrong:** importing a script runs it. One of them sells.
**How to avoid:** guards first, inert env always, rails in every child.
**Warning signs:** any output from a smoke child beyond the env loader line.

### Pitfall 3: a mock that stops matching
**What goes wrong:** the specifier changes in `src/` but not in `vi.mock`, and the real module loads.
**How to avoid:** change both in one commit. `check:vi-mock` proves that a specifier resolves, not that `src/` uses the same one, so bare packages (`telegram/…`) need an eye.
**Warning signs:** the rails report a denied connection to Telegram.

### Pitfall 4: fixtures that pass because nothing ran
**What goes wrong:** once CLIs are inert on import, a fixture that only imports one exits 0 having done nothing.
**How to avoid:** call the exported `main`. Treat a child's exit 0 with no output as a failure.
**Warning signs:** in the spike, `pauseCli` got exit 0 where it expected 2, and `preflightRpcFailure.ts` hung because nothing ended it.

### Pitfall 5: an ES module's imports run before its first statement
**How to avoid:** see the anti-patterns. Put "must run first" code in its own module.

### Pitfall 6: the wrong ethers copy in a check
**What goes wrong:** `instanceof` against an ethers class is false across the two copies.
**Status:** no `instanceof` in `src/` has an ethers class on its right side. Every one compares with a built-in or a class defined in `src/`. The census for AC-43 is therefore a list with nothing to fix, but it should be produced by a type-aware script, not by reading.

## Docs and references to ts-node

`git grep ts-node` outside `contracts/` and `.planning/` finds references in 15 npm scripts, the workflow, `README.md`, three files under `docs/`, the headers of most scripts, four scripts that spawn it by path (`db-upgrade.ts`, `deliberate-buy.ts`, `check-real-db-migration.ts`, `check-knownbug-flips.ts`, and `revert-proof.ts` as a fifth), six lines in four `src/` files, and the test harness.

Allow-list candidates for AC-49: the `cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts` command in `src/preflight.ts` (two lines) and `going-live.md` (two lines), and `test/fork/fixtures/realLaunches/README.md` only if it is treated as a record.

Two more stale facts in the same files: `going-live.md:236` says the bot exits "within 5s" after Ctrl+C (the grace window is 8 seconds), and `docs/DEVELOPMENT.md` describes `npm run build`, ESLint 9 and the CommonJS package type.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| ts-node | Node type stripping, stable since 24.12 and 25.2 | 2025 | No runner. No type check at start, so the `tsc` gate carries it |
| `module.register()` | `module.registerHooks()` | Deprecated in Node 26 | Use the synchronous hooks in probes |
| `tseslint.config()` | `defineConfig` from `eslint/config` | ESLint 9.22+ | New config form |
| `moduleResolution: node` | `nodenext` or `bundler` | Error in TS 7 | Old tsconfigs cannot survive |

**Out of date in the older research:** STACK.md's count of parameter properties, the `tsx` and "Node 24 floor" advice, setup-node 7.1.0 (now 7.2.0), and `@typescript/native` as the alias name.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `npm ci`, the smoke and the suites behave on Linux as on Windows | Standard Stack, CI | The phase's PR goes red on first run. The binaries are in the lockfile, but nothing was run |
| A2 | paths-filter fails on a PR with only `contents: read` | CI | None. The added scope is documented by the action and read-only |
| A3 | The remaining spike failures go green with the listed fixes | What broke in the spike | More time in the flip. Causes were read from failure output, and only the Vitest 5 fixes were proven green |
| A4 | `npm start` will return the prompt early on Ctrl+C (D-06's reading of npm's source) | Operator proof | None. The proof decides, and D-07 covers both outcomes |

## Open Questions

1. **Contracts deploy command (conflict 1).** Operator ruling needed: amend AC-30 for a one-line logger change, or accept the break until Phase 30. Recommendation: the one-line change.
2. **TOOL-F1 (conflict 2).** The SPEC requires asking. Recommendation: keep the TS 6 alias, name #10940 as the tracker, and look again when TypeScript 7.1 is released.
3. **Does the `paths` entry meet NAC-06?** It is not on NAC-06's list, but it affects type errors, so say it plainly in the plan. Recommendation: yes, with the comment and the Phase 29 removal note.
4. **How are script floors kept "first" under ESM?** One shared side-effect module with a per-tool table is recommended. The alternative, a call after the imports, weakens an existing check (NAC-03).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node 26.15.0 by absolute path | Everything | ✓ | 26.15.0, npm 11.21.3 | — |
| Node 24.18.0 and 24.21.0 | AC-61 real-Node probe | ✓ | under the nvm folder | — |
| Node 18, 20, 22.16 | Old-Node behavior | ✓ | 18.20.8, 20.19.4, 22.16.0 | — |
| gh | Action SHAs, PR | ✓ | 2.103.2 | `git ls-remote` |
| winpty | D-08 escalation | ✓ | `/usr/bin/winpty` | — |
| Hardhat compile in `contracts/` | AC-30 | ✓ | compiled 14 files under the ESM root | — |
| `ETH_FORK_RPC_URL` | Fork run | Operator's shell only | — | None: operator-run |
| Linux | CI parity | ✗ | — | The phase's PR |

**Missing with no fallback:** none that blocks execution. The fork run, the Ctrl+C proof and the CI run need the operator or the PR.

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | Vitest 4.1.2 today, 5.1.2 after the first step |
| Config file | `vitest.config.ts` (projects unit, integration, realpath, fork) |
| Quick run command | `npx vitest run --project unit <files>` with Node 26.15.0 first on PATH |
| Full suite command | `npm test`, wrapped by `verify-prod-untouched` at a wave gate (10 to 13 minutes) |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| TOOL-01 | Per-file counts equal, differences explained | gate | `node scripts/vitest-count-diff.ts <v4.json> <v5.json>` | ❌ Wave 0 |
| TOOL-01 | Fork cases counted without running | gate | `npx vitest list --project fork --static-parse --json` plus expansion | ❌ Wave 0 |
| TOOL-01 | Rails and sequential fork files hold | unit | `npx vitest run --project unit test/unit/rails` | ✅ |
| TOOL-02 | Lint scope, counts, exit-code rule | gate | `npm run lint` | ❌ |
| TOOL-02 | Config differs from the preset only as recorded | unit | a `--print-config` comparison test | ❌ |
| TOOL-03 | Root and dashboard clean on TS 7, root clean on TS 6 | gate | `npm run typecheck` (by path, asserts major 7) | ❌ |
| TOOL-03 | Phase 24 proofs unchanged | gate | `node .planning/audit/tools/check.ts --stage phase24` (slow: run in the background) | ✅ |
| TOOL-04 | Every `.ts` file is in the program | unit | compare `--listFilesOnly` with `git ls-files` | ❌ |
| TOOL-05 | Every entry imports inertly | smoke | `node scripts/import-smoke.ts` | ❌ |
| TOOL-05 | Evaluation order and lock-before-state | integration | railed child with `registerHooks`; a held lock makes `main.ts` refuse before the bot loads | ❌ |
| TOOL-05 | Children are plain `node` | unit | `test/unit/rails/childRails.test.ts` | ✅ needs edits |
| TOOL-05 | Singletons once; duplicates refused | unit | `test/unit/guards/singleton.test.ts` plus a registry count on the booted graph | ✅ needs edits / ❌ |
| TOOL-05 | Both ethers copies faked; Flashbots recordings equal | realpath | `npx vitest run --project realpath test/realpath/harness.test.ts test/realpath/scenarios` | ✅ needs edits |
| TOOL-05 | `node src/bot.ts` refuses | integration | `npx vitest run --project integration test/integration/directEntryGuard.test.ts` | ✅ |
| TOOL-05 | Bot floor below, at and above 26.15.0 | unit | a test of the pure function, plus a probe with Node 24 where installed | ❌ |
| TOOL-06 | State machine unchanged | unit | `npx vitest run --project unit test/unit/bot/twoStageSigint.test.ts` | ✅ |
| TOOL-06 | One Ctrl+C in both shells | manual | operator-run; a real console signal cannot be produced from a test | ❌ entry file |
| TOOL-07 | Only allow-listed ts-node references | unit | a `git grep` test with the allow-list | ❌ |
| CI-04 | Every action pinned | gate | `node scripts/check-action-pins.ts` | ❌ |
| CI-04 | paths-filter works on a PR | manual | the phase's PR | — |

### Sampling Rate
- **Per task commit:** the tests of the files touched, under 30 seconds where possible.
- **Per wave:** one full gate: both type checks, the railed suite, recordings, mock gates, census and its floor history, commits, `check.ts` triage and phase24, format, knip, cycles, the smoke. No per-plan full runs (D-02).
- **Phase gate:** the full gate, the operator's fork run and the Ctrl+C results before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] Vitest 4 JSON report at the phase-start commit, captured **before** the bump, from a copy outside `%TEMP%` or the repo itself
- [ ] `scripts/vitest-count-diff.ts`, with a failing fixture for a missing file, zero tests and "no test suite found" (AC-03)
- [ ] `gate/wave-gate.sh` for Phase 26, on plain `node` and Node 26.15.0
- [ ] Guards and exported `main` in the 15 command scripts without a guard, before the smoke (the 16th file without one is the Vitest config module)

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | unchanged |
| V3 Session Management | no | unchanged |
| V4 Access Control | yes (CI token) | `permissions: contents: read`, one named extra read scope |
| V5 Input Validation | yes (unchanged code) | `parseArgs` strict mode in `main.ts` stays as is |
| V6 Cryptography | no | ethers unchanged; no new crypto |
| V14 Configuration | yes | exact pins, lockfile integrity, SHA-pinned actions |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Moved action tag | Tampering | 40-character SHA plus the pin check |
| Compromised or look-alike npm package | Tampering | Exact versions, `npm ci`, `npm audit signatures`, the version checkpoint |
| `npx ts-node` fetched from the registry after removal | Tampering | No `npx ts-node` left in any root doc or script |
| A second nonce authority from a duplicate module | Tampering | `registerSingleton` with RED proofs under ESM |
| A test or smoke reaching live funds, `.env` or `data/` | Elevation of privilege | Rails preload in every child, inert env, guards in scripts |
| A preload flag used to disable the rails | Tampering | `spawnRailedChild` refuses `-r`, `--import`, `--loader` and `--env-file` |
| Secrets in new CI logs | Information disclosure | Lint and smoke print counts and entry names only |

## Sources

### Primary (HIGH confidence)
- Spikes in clones of commit `c0c9bf8b`, listed in "How this was measured"
- npm registry (`npm view`, 2026-12-14) for versions, dates, peers and engines
- GitHub API (2026-12-14) for action releases and commit SHAs
- Source read in this repo: `src/main.ts`, `src/bot.ts` 6640-7147, `src/guards/*`, `src/utils/provider.ts`, `test/rails/*`, `test/realpath/harness/*`, `scripts/*`, `.github/workflows/test.yml`
- npm 11.21.3 `@npmcli/run-script/lib/signal-manager.js` (installed copy)

### Secondary (MEDIUM confidence)
- https://vitest.dev/guide/migration.html (Vitest 4 to 5)
- https://nodejs.org/docs/latest-v26.x/api/typescript.html (type stripping rules)
- https://nodejs.org/docs/latest-v26.x/api/module.html (`registerHooks`, `syncBuiltinESMExports`)
- typescript-eslint issues #10940, #12518, #13294 and pull requests #12803, #13318; `docs/packages/Parser.mdx` at v8.76.0
- https://github.com/dorny/paths-filter (permissions); release notes of the four actions

### Tertiary (LOW confidence)
- `.planning/research/STACK.md` and `PITFALLS.md` (2026-11-06), used as a starting point and corrected above

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Installed and run. Linux untested.
- Architecture: HIGH. The ESM boot path, guards and dual ethers ran under real Node.
- Order constraints: HIGH for the states in the table.
- Pitfalls: HIGH. Most were hit in the spike.
- CI: MEDIUM. SHAs are verified, behavior on a PR is not.

**Research date:** 2026-12-14
**Valid until:** 2026-12-21 for versions (typescript-eslint and TypeScript 7.1 are moving). 30 days for the rest.
