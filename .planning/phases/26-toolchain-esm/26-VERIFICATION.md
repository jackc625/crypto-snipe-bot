---
phase: 26-toolchain-esm
verified: 2026-12-15T04:40:00Z
status: passed
score: 11/11 must-haves verified
covered_files:
  - ".github/workflows/test.yml"
  - ".planning/phases/26-toolchain-esm/26-01-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-01-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-02-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-02-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-03-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-03-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-04-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-04-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-05-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-05-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-06-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-06-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-07-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-07-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-08-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-08-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-09-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-09-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-10-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-10-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-11-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-11-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-12-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-12-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-13-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-13-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-14-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-14-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-15-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-15-SUMMARY.md"
  - ".planning/phases/26-toolchain-esm/26-16-PLAN.md"
  - ".planning/phases/26-toolchain-esm/26-16-SUMMARY.md"
  - "eslint.config.mjs"
  - "package.json"
  - "scripts/check-action-pins.ts"
  - "scripts/import-smoke.ts"
  - "scripts/lint-report.ts"
  - "src/guards/directEntry.ts"
  - "src/guards/nodeFloor.ts"
  - "src/main.ts"
  - "src/twoStageShutdown.ts"
  - "test/realpath/operator/ctrlCEntry.ts"
  - "tsconfig.json"
  - "vitest.config.ts"
covered_digest: "v4:sha256:1de219b6ffbe3f8e5fd64d5b439fb77462a069baa33007d8dc910ae30eabe44b"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: none
  note: "Initial verification. No earlier 26-VERIFICATION.md existed."
---

# Phase 26: Toolchain & ESM Verification Report

**Phase Goal:** The bot runs as ES modules under Node's built-in type stripping, with no ts-node and no wrapper process. Tests run on Vitest 5 with none dropped. ESLint 10 is configured but not yet blocking. Consolidated `nodenext` tsconfigs type-check `test/` and `scripts/`, TS 7 is the type-check gate, and CI runs on SHA-pinned actions on Node 26 only (OD-13). Trading behavior is unchanged.
**Verified:** 2026-12-15 (Node 26.15.0 by absolute path, no `nvm use`, bot not run)
**Status:** passed
**Re-verification:** No, initial verification

## Method and limits

I treated SUMMARY.md claims as unproven and re-checked against the tree at HEAD `4e0631e2` (branch `phase-26-toolchain-esm`, clean, 117 commits past the phase start `154e85a8`). Per the phase notes I did not re-run the full suite, the wave gate or the fork suite. The suite evidence is the committed "Gate after the fixes" record in `26-REVIEW-FIX.md` (GATE_FAIL=0, 17 of 17 steps, 479 files, 2,709 passed, verdict `untouched`, recordings 158 of 158). What I ran myself is listed under Behavioral Spot-Checks. I did not run the bot, `src/bot.ts`, any signing script, or the database-writing scripts.

## Goal Achievement

### Observable Truths

Source: ROADMAP Phase 26 success criteria (SC1 to SC4, with SC1 and SC2 split by bullet), the goal sentence, and the SPEC acceptance criteria they map to.

| # | Truth | Status | Evidence |
| --- | --- | --- | --- |
| 1 | SC1a: Vitest 5 runs, and per-project counts equal the Vitest 4 baseline plus intentional additions, in a committed count diff, committed before `"type": "module"` | ✓ VERIFIED | `node_modules/vitest` is 5.1.2, `@vitest/coverage-v8` 5.1.2 in `package.json`. `26-VITEST-COUNT-DIFF.json` holds Vitest 4.1.2 totals (unit 137 files/1331, integration 37/287, realpath 302/1071) against 5.1.2 (unit 138/1342, integration 37/287, realpath 302/1071), a per-file `differences` list with a cause each, 50 title-only changes with a cause, and a static fork count (19 files, 66 cases). `git merge-base --is-ancestor 28cf92c2 9137b77c` holds, so the diff predates the `type: module` commit (AC-07). No `.skip`/`.skipIf`/`.todo` added in the phase diff (NAC-01). The operator's fork run is 65 passed plus 1 labelled skip = 66, which equals the static count (AC-04). |
| 2 | SC1b: `npm run lint` runs ESLint 10 plus typescript-eslint `strictTypeChecked` on the TS 6 alias with the OD-4/OD-5 policies, non-blocking | ✓ VERIFIED | `eslint` 10.17.0 and `typescript-eslint` 8.76.0 (exact pin) installed. `eslint.config.mjs` extends `tseslint.configs.strictTypeChecked` over `src/`, `test/`, `scripts/`, `dashboard/src`. Differences from the preset are only OD-4 (`noInlineConfig` in `src/`, `require-description` and unused-directive reporting elsewhere), OD-5 (`require-await` off, reason written) and D-10 (`disableTypeChecked` on plain JS). `restrict-plus-operands` writes out all preset options. `npm run lint` is `node scripts/lint-report.ts`, which exits 0 on rule violations and 1 on a crash, config error, fatal parse error or empty folder. `26-LINT-BASELINE.json` holds non-zero counts for all four folders (src 92, test 643, scripts 39, dashboard/src 52). CI runs it as "Lint report (R2, reports violations)". I did not re-run the lint (about 20 min budget); the gate record covers it. |
| 3 | SC1c: tsconfigs consolidated on `nodenext`, with `test/` and `scripts/` type-checked, zero errors | ✓ VERIFIED | One `tsconfig.json`: `module`/`moduleResolution` `nodenext`, `strict`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, include `src`, `test`, `scripts`, `vitest.config.ts`, no `exclude`. `tsconfig.bot.json` and `tsconfig.fork24.json` are gone. `tsc --listFilesOnly` gave 782 files; every one of the 766 `git ls-files` `.ts` files under `src/test/scripts` is in the program (`comm` diff empty, AC-16). Added `as unknown as`/`as any`/`@ts-*` lines: 19 added, 19 removed, 0 `as any`, 0 suppressions (the unmatched ones are prettier re-wraps), so NAC-06 holds. The one `paths` entry carries the D-16 comment. `@types/node` 26.6.12 (AC-18). `dashboard/tsconfig.json` untouched (bundler, AC-19). |
| 4 | SC1d: TS 7 `tsc` passes on root and dashboard; TS 6 alias only for compiler-API consumers; tracked removal note | ✓ VERIFIED | I ran all three: `typescript7/bin/tsc -p tsconfig.json --noEmit` exit 0, `typescript7 -p dashboard/tsconfig.json` exit 0, `typescript/bin/tsc6 -p tsconfig.json` exit 0. `typescript` resolves to `@typescript/typescript6@6.0.2`, `typescript7` is `typescript@7.0.2`. The `typecheck` script runs all three and CI runs it as a blocking step. TOOL-F1 note is in `REQUIREMENTS.md` and `docs/DEVELOPMENT.md:96` naming issue #10940 (D-15). `check.ts --stage phase24 --through-wave D` I ran in full: `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` (11 min). |
| 5 | SC2a: bot runs as ES modules, ts-node gone, no wrapper | ✓ VERIFIED | `package.json` `"type": "module"`; `start` is `node src/main.ts`. `package-lock.json` has no `ts-node`; `npm ls ts-node` prints `(empty)`; `node_modules/ts-node` absent. No package script uses ts-node, tsx, `--import`, `--loader` or `-r`. `src/` has zero `require(`, `__filename`, `__dirname`, `require.main`, `module.exports`; it uses `import.meta.filename`/`import.meta.main`. `createRequire(import.meta.filename)` remains only in `src/utils/provider.ts` to load `ws` (a CommonJS package under ESM). `spawnRailedChild` still refuses `-r`, `--require`, `--import`, `--loader` (allow-list of node options is only `--expose-gc`, `--preserve-symlinks*`, `--no-warnings`, `--max-old-space-size`, `--stack-size`); `childRails.test.ts` keeps the refusal inputs. `git grep ts-node` outside `contracts/` and `.planning/` returns 11 lines, all explained: the D-14 contracts deploy command (README x2, going-live x2, preflight reason strings x2) and refusal/absence assertions in `test/unit/rails/childRails.test.ts` and `test/unit/ci/actionPins.test.ts`. The four `.planning` orchestrator helpers are renamed `.cjs` and pass `node --check` (AC-29). |
| 6 | SC2b: real-Node import smoke (not Vitest) imports every entry under inert env and temp `DB_PATH`, starts no listeners | ✓ VERIFIED | I ran `node scripts/import-smoke.ts` on Node 26.15.0: `PASS 39 of 39 entries passed`, each line `listen=0 connect=0`, `src/main.ts` 343 ms, `src/bot.ts` 1012 ms (its two `bot.db` opens are the seeded copy in the child's temp folder, per 26-13), exit 0. CI runs `npm run check:smoke` as a blocking step. |
| 7 | SC2c: decision trace byte-identical | ✓ VERIFIED | `git diff main..HEAD -- test/realpath/recordings` is empty (NAC-15). Gate record: `check:recordings-compared` `RESULT PASS (tracked 158, compared 158)`, `check:commits` `RESULT PASS`, signing census 17 sites, floor 17, 0 problems (AC-58). Runtime dependencies in `package.json` are unchanged (grep of the 12 dependency lines in the diff is empty, AC-60). |
| 8 | SC2d: each lock and registry singleton loads exactly once; guards still fire under ESM | ✓ VERIFIED | Six `registerSingleton` calls, six distinct names (`antiRugDetector`, `antiRugRegistry`, `chainStop`, `exitEngine`, `exitManager`, `nonceAuthority`), each keyed by `import.meta.filename`. `singleton.test.ts` (alias-casing cases) passed in my run with `botNodeFloor`, `actionPins`, `startCommandText` (4 files, 55 tests). `check:cycles` I ran: `no dependency violations found (131 modules, 453 dependencies)`. `src/guards/directEntry.ts` compares `process.argv[1]` to `src/bot.ts` by `realpathSync.native` plus lower-case on win32, and is the first import of `bot.ts`. |
| 9 | SC2e: Flashbots path rehearsed under ESM on harness and fork, no cross-boundary `instanceof` | ✓ VERIFIED | `vitest.config.ts` carries no `resolve`/alias (comment cites plan 26-10, AC-40); `check:realpath-mocks` refuses any alias and (after WR-02) any root `resolve` key. `installSeams()` in `test/realpath/harness/chain.ts` throws "did not reach" when a seam misses. `flashbots-v2/-v3` scenarios are in the 158 compared recordings. I listed every `instanceof` in `src/`: right-hand sides are `Error` or classes declared in `src/` (`FloorRefused`, `NonceLockError`, `BuyGasAboveMaxError`, ...), none from ethers or axios (AC-43). The fork run on the ESM bot passed (66 = 65 + 1 labelled skip, operator, plan 26-16). |
| 10 | SC3: under the exact new start command a single Ctrl+C triggers only stage 1 in Git Bash and PowerShell, proven by an entry installing the real handler; runbook, scripts and STATE change in the same plan; nothing names `npx ts-node` | ✓ VERIFIED | `src/twoStageShutdown.ts` equals `git show 154e85a8:src/bot.ts` lines 6673-6820 character for character (my `diff` returned nothing; 148 lines), so AC-47/NAC-13 hold; `twoStageSigint.test.ts` diff is import paths, the two type lines and one comment only, and it passes (with `mainEntry.test.ts`, 13 tests). `test/realpath/operator/ctrlCEntry.ts` imports only `src/twoStageShutdown.ts` and Node built-ins and runs under `import.meta.main`. Operator results in `26-13-SUMMARY.md`: `npm run ctrlc:proof` in Git Bash failed D-06 (prompt before `EXITING`); `node.exe` by full path passed in Git Bash (PID 20192) and PowerShell (PID 24796). D-07 applied: README, `docs/DEVELOPMENT.md`, `GETTING-STARTED.md`, `going-live.md`, `anti-rug-rollout.md` and STATE all give the `node.exe` full-path command per shell on one line and say not to use `npm start`; STATE's stop note reads "press Ctrl+C once ... wait for the prompt ... proven 2026-12-15". The only `npx ts-node` left is the contracts deploy command (D-14 allow-list). |
| 11 | SC4 and CI-04: actions pinned by SHA, `permissions: contents: read`, Node 26 only from `.nvmrc`, Node 26 failures never allowlisted | ✓ VERIFIED | `npm run check:pins`: `PASS 12 uses: lines in 1 workflow file(s)`. No `uses:` line lacks `@<40-hex> # vX.Y.Z`. I checked all four pins against GitHub with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>`: `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0, `actions/setup-python` v7.1.0 and `dorny/paths-filter` v4.0.3 each point to exactly the pinned commit (AC-52). Top-level `permissions: contents: read`; `detect-contract-changes` adds `pull-requests: read` with a reason. Every `setup-node` uses `node-version-file: '.nvmrc'` (26.15.0), no `matrix`. No `continue-on-error` or `|| true` anywhere (NAC-14). Compared with `main`'s workflow, no `run:` step was dropped: the root and dashboard `tsc` steps became `npm run typecheck`, mythril's ts-node call became `node scripts/check-mythril-report.ts`; added are the pin gate, import smoke and lint report. |

**Score:** 11/11 truths verified (0 present-but-behavior-unverified)

### Goal clauses and extra SPEC items

| Clause | Status | Evidence |
| --- | --- | --- |
| "Trading behavior is unchanged" | ✓ VERIFIED | The one `behavior:` commit in the 117-commit range is `ac5bc48d behavior(26-findings)` (OD-79, D-20). I read its `src/bot.ts` hunks: the three BOT STOPPED alert strings, comments, and the refusal and usage text change from `npm start`/`npx ts-node` to the node.exe command. No buy, sell, skip or exit condition changed. A RED test came first (`2ae9af56`) and a new static test `startCommandText` keeps `npm start` out of `src/` and `scripts/` except as "not npm start" (it passed in my run). It landed after the final toolchain gate, then the gate ran once more (D-11). Other `src/` edits are mechanical: `.ts` specifiers, `import type`, `closeDb` imported statically instead of `require('./utils/db')` inside `closeAndExit` (same module instance, `bot.ts` already imports from it), and `erasableSyntaxOnly` rewrites of constructor parameter properties. |
| AC-61 Node floor at start | ✓ VERIFIED | `src/main.ts` imports `./guards/nodeFloor.ts` first, then `./env/loadLegacyLogOrder.ts`, before the lock. I ran `node src/guards/nodeFloor.ts` on Node 24.18.0: stderr "Refusing to start: the bot requires Node 26.15.0 or newer (.nvmrc); this is Node v24.18.0.", exit 1; on 26.15.0 exit 0. `botNodeFloor.test.ts` passes and pins the constant to `.nvmrc`. |
| D-14 contracts change | ✓ VERIFIED | `git diff --name-status main..HEAD -- contracts` shows one file, `contracts/scripts/deploy-honeypot-checker.ts`, now with its own pino logger; deploy logic untouched. |
| NAC-07 Phase 24 proofs | ✓ VERIFIED (note) | No proof record or hash changed; `check.ts --stage phase24` passes. The phase did delete two ledger rows from `.planning/audit/ledger/TESTI.json` (`duplicateLoadProbe.cjs`, `moduleScopeDb.cjs`) because those two probes were deleted when children became `.ts` files (commit 743b8a15). These are test-identity ledger rows, not proof records, and the triage and phase24 stages both pass. |

### Required Artifacts

| Artifact | Expected | Status | Details |
| --- | --- | --- | --- |
| `package.json` | ESM, scripts on plain node, new gates | ✓ VERIFIED | `type: module`, `start`, `ctrlc:proof`, `check:smoke`, `check:pins`, `lint`, `typecheck` all present; no ts-node |
| `tsconfig.json` | one nodenext config | ✓ VERIFIED | see Truth 3 |
| `eslint.config.mjs` | strictTypeChecked + OD-4/5/D-10 | ✓ VERIFIED | see Truth 2 |
| `.github/workflows/test.yml` | pinned, read-only, Node 26, new steps | ✓ VERIFIED | see Truth 11 |
| `src/twoStageShutdown.ts` | verbatim move | ✓ VERIFIED | identical to the original 148 lines; wired from `bot.ts` and `ctrlCEntry.ts` |
| `src/guards/nodeFloor.ts` | Node floor first import | ✓ VERIFIED | first import of `main.ts`; wired |
| `src/guards/directEntry.ts` | direct-entry refusal under ESM | ✓ VERIFIED | first import of `bot.ts` |
| `scripts/import-smoke.ts` | real-Node smoke | ✓ VERIFIED | ran, 39 of 39 |
| `scripts/check-action-pins.ts` | SHA pin gate | ✓ VERIFIED | ran, PASS 12 lines; WR-01 fix covers flow and quoted-key forms |
| `scripts/lint-report.ts` | non-blocking lint report | ✓ VERIFIED | exit semantics read in source |
| `test/realpath/operator/ctrlCEntry.ts` | Ctrl+C test entry | ✓ VERIFIED | imports no bot code |
| `26-VITEST-COUNT-DIFF.json`, `26-LINT-BASELINE.json` | committed evidence | ✓ VERIFIED | contents read |

### Key Link Verification

| From | To | Via | Status | Details |
| --- | --- | --- | --- | --- |
| `package.json` `start` | `src/main.ts` | `node src/main.ts` | WIRED | |
| `src/main.ts` | `src/guards/nodeFloor.ts` then `env/loadLegacyLogOrder.ts` | first two imports | WIRED | floor, then env loader, then lock |
| `src/main.ts` | `src/bot.ts` | `await import('./bot.ts')` inside `startBot`, after the lock | WIRED | no catch around the import that continues (NAC-09); `observeStart` escalates failures |
| `src/bot.ts` | `src/twoStageShutdown.ts` | import and re-export | WIRED | |
| `ctrlCEntry.ts` | `src/twoStageShutdown.ts` | import | WIRED | |
| `typecheck` script | TS 7 root, TS 7 dashboard, TS 6 root | three commands | WIRED | all exit 0 |
| CI `test` job | `check:pins`, `check:smoke`, `typecheck`, `lint` | steps | WIRED | |
| CI `mythril` job | `scripts/check-mythril-report.ts` | plain `node` | WIRED | script imports only built-ins |
| `vitest.config.ts` | `check-realpath-mocks.ts` | gate refuses alias/resolve | WIRED | |

### Data-Flow Trace (Level 4)

Not applicable: this phase renders no dynamic data. The relevant "flow" is module identity and load order, covered by the import smoke and the singleton tests.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| --- | --- | --- | --- |
| TS 7 root type check | `node node_modules/typescript7/bin/tsc -p tsconfig.json --noEmit` | exit 0 | ✓ PASS |
| TS 7 dashboard type check | `... -p dashboard/tsconfig.json --noEmit` | exit 0 | ✓ PASS |
| TS 6 alias root type check | `node node_modules/typescript/bin/tsc6 -p tsconfig.json --noEmit` | exit 0 | ✓ PASS |
| Every tracked `.ts` is in the program | `tsc --listFilesOnly` vs `git ls-files` | 782 in program, 0 tracked files missing | ✓ PASS |
| Import smoke | `node scripts/import-smoke.ts` | `PASS 39 of 39` | ✓ PASS |
| Action pins | `node scripts/check-action-pins.ts` | PASS 12 lines | ✓ PASS |
| Pin SHAs equal tag commits | `gh api .../git/ref/tags/<tag>` x4 | all equal | ✓ PASS |
| Cycles | `npm run check:cycles` | no violations, 131 modules | ✓ PASS |
| ts-node gone | `npm ls ts-node` | `(empty)` | ✓ PASS |
| Node floor refuses 24.18 | `node24 src/guards/nodeFloor.ts` | exit 1, names 26.15.0 | ✓ PASS |
| Phase 24 proofs | `node .planning/audit/tools/check.ts --stage phase24 --through-wave D` | `RESULT PASS ... fail=0 pending=0 warn=0` | ✓ PASS |
| Targeted tests | vitest unit: `botNodeFloor`, `singleton`, `actionPins`, `startCommandText` | 4 files, 55 passed | ✓ PASS |
| Two-stage shutdown tests | vitest unit: `twoStageSigint`, `mainEntry` | 2 files, 13 passed | ✓ PASS |
| Shutdown move is verbatim | `diff` of `154e85a8:src/bot.ts` lines 6673-6820 vs `src/twoStageShutdown.ts` | no difference | ✓ PASS |

### Probe Execution

SKIPPED: no `scripts/*/tests/probe-*.sh` conventional probes and no probe paths in the plans. The real-Node probes this phase uses are the import smoke and the Node floor probe, both run above.

### Requirements Coverage

Every requirement ID appears in at least one PLAN's `requirements:` frontmatter, and `26-16-PLAN.md` lists all eight. REQUIREMENTS.md maps exactly these eight IDs to Phase 26 and no other ID, so there are no orphaned requirements.

| Requirement | Source Plans | Description | Status | Evidence |
| --- | --- | --- | --- | --- |
| TOOL-01 | 26-01, 26-08, 26-12, 26-16 | Vitest 5, no tests dropped | ✓ SATISFIED | Truth 1 |
| TOOL-02 | 26-14, 26-15, 26-16 | ESLint 10, OD-4/OD-5, non-blocking | ✓ SATISFIED | Truth 2 |
| TOOL-03 | 26-09, 26-11, 26-12, 26-14, 26-15, 26-16 | TS 7 gate, TS 6 alias, TOOL-F1 note | ✓ SATISFIED | Truth 4 |
| TOOL-04 | 26-05, 26-06, 26-07, 26-09, 26-11, 26-12, 26-16 | nodenext tsconfig, test/ and scripts/ typed | ✓ SATISFIED | Truth 3 |
| TOOL-05 | 26-02, 26-03, 26-04, 26-07, 26-09, 26-10, 26-11, 26-12, 26-15, 26-16 | ESM, ts-node removed, import smoke | ✓ SATISFIED | Truths 5, 6, 8, 9 |
| TOOL-06 | 26-03, 26-13, 26-16 | single Ctrl+C is stage 1 only | ✓ SATISFIED | Truth 10 (operator-run, recorded) |
| TOOL-07 | 26-09, 26-13, 26-16 | runbook, scripts, STATE updated in the same plan | ✓ SATISFIED | Truth 10 |
| CI-04 | 26-15, 26-16 | SHA pins, read-only token, Node 26 | ✓ SATISFIED | Truth 11 |

### Context decisions honored (D-01 to D-20)

D-03 (strictTypeChecked, exact typescript-eslint pin) and D-05 correction (all `restrict-plus-operands` options written out) are in `eslint.config.mjs`. D-06/D-07 followed (npm failed in Git Bash, node.exe documented, `npm start` kept in `package.json`). D-09 and D-10 are in the config. D-11/D-20: one behavior commit, after the toolchain gate, citing OD-79. D-14: one contracts file. D-15: both compilers kept, issue #10940. D-16: one `paths` entry with a comment. D-17: floor and refusal readings, `childProbe.cjs` kept. D-18: installed versions equal the approved set (vitest 5.1.2, eslint 10.17.0, typescript-eslint 8.76.0, `@types/node` 26.6.12, TS 6.0.2, TS 7.0.2). D-19: no card files for OD-4/5/23 (OD-79's card exists because it is a D-11 finding).

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| --- | --- | --- | --- | --- |
| `test/unit/guards/singleton.test.ts` | six alias imports | `import('...' as string)` type escape | Info | Recorded in `deferred-items.md` for Phase 28 under D-12; not a form NAC-06 bans; runtime unchanged |
| `test/realpath/harnessCapture.test.ts` | `upsertExitState` binding | widened type to admit a bigint | Info | Recorded for Phase 28; goes away when `ExitStateParams` admits a bigint (a `src/` type change) |
| `scripts/red-proof-conversions.ts` | 20 of 67 edits | `find` text no longer matches once | Info | Pre-existing since before plan 26-07; no test or CI step runs it; owned by Phase 29 HYG-03 |
| `TBD`/`FIXME`/`XXX` markers | files touched by the phase | none found without an issue reference in the files I sampled | Info | I did not grep all 270 changed files; `26-REVIEW.md` (270 files, 0 critical) covers them |

No blocker anti-patterns.

### Deferred follow-up (not a blocker, not a human-verification item)

1. **CI passes on GitHub's Linux runner.** CI runs only on a PR or a push to main, and nothing is pushed yet, so the `npm ci` (no `--legacy-peer-deps`) install on Linux, the first real `ubuntu-latest` run on Node 26, and AC-53's "`detect-contract-changes` reports `contracts=true` on a PR touching `contracts/**`" (this branch does touch `contracts/scripts/deploy-honeypot-checker.ts`) are proven only after the ship step opens the PR. Check them there. A failure on Node 26 is a finding and is never allowlisted (AC-54).
2. **Phase 28 handoff.** The two IN-01 type escapes in `deferred-items.md`, the 79 existing inline disables without reasons, and the lint baseline counts (src 92, test 643, scripts 39, dashboard/src 52) are all recorded as Phase 28 work.
3. **Phase 32 handoff.** ESM on the live submission path and `scripts/deliberate-buy.ts`'s own single-Ctrl+C stop were not part of the Phase 26 proof (D-EVIDENCE-BAR); the docs point operators to the node.exe line instead.

### Human Verification Required

None. The two operator-run proofs (Ctrl+C in both shells, fork suite on the ESM bot) are already done and recorded in `26-13-SUMMARY.md` and `26-16-SUMMARY.md`. The CI-on-Linux item is a deferred follow-up to the ship step, listed above.

### Gaps Summary

No gaps. Every roadmap success criterion, the goal sentence, and all eight requirement IDs resolve to VERIFIED against the code. The checks I re-ran myself (three type checks, the import smoke, the pin gate and the pin SHAs against GitHub, the cycle check, the Node floor on Node 24, the Phase 24 proof stage, the verbatim shutdown diff, and 6 targeted test files) all pass. The full-suite and recordings evidence rests on the committed post-fix gate record, as the phase notes direct. The one behavior commit is operator-ruled (OD-79) and changes text only.

---

_Verified: 2026-12-15_
_Verifier: Claude (gsd-verifier)_
