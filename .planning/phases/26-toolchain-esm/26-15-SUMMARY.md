---
phase: 26-toolchain-esm
plan: 15
subsystem: infra
tags: [ci, github-actions, sha-pins, permissions, eslint-10, typescript-eslint, strictTypeChecked, lint-baseline, typescript-7, import-smoke]

requires:
  - phase: 26-toolchain-esm
    provides: "npm run typecheck (26-11/26-12), npm run check:smoke (26-11, 37 entries after 26-13), the TypeScript 6 alias for ESLint (26-05), the plain-node scripts (26-09), D-14's own pino logger in the deploy CLI (26-03)"
provides:
  - "CI pinned to commit SHAs with tag comments (12 uses: lines), top-level permissions contents: read, pull-requests: read only on detect-contract-changes"
  - "npm run check:pins (scripts/check-action-pins.ts), a blocking CI step"
  - "CI runs npm run typecheck, npm run check:smoke and npm run lint; the mythril gate runs with plain node and that job has no root npm ci"
  - "eslint.config.mjs: strictTypeChecked with the OD-4 (D-09), OD-5 and D-10 exceptions, each with its reason"
  - "npm run lint (scripts/lint-report.ts, --out): fails only on an unsound lint run"
  - ".planning/phases/26-toolchain-esm/26-LINT-BASELINE.json: counts by rule and by file"
affects: [26-16, 28, 31]

actuals:
  tokens: 63846
  tasks: 2
  commits: 2
plan_head_before: a923b07704bece6615a90c4aa0b90f28cb878dec
plan_head_after: 6fa5db5fda4e1b613e7b9623cac72738cad310b6

tech-stack:
  added: ["@eslint-community/eslint-plugin-eslint-comments 4.8.1 (dev, exact)"]
  patterns:
    - "Every GitHub Actions uses: is owner/repo@<40-hex SHA> # vX.Y.Z, checked offline by npm run check:pins"
    - "A lint wrapper decides the exit from ESLint's JSON report, not from ESLint's exit code alone"

key-files:
  created:
    - scripts/check-action-pins.ts
    - scripts/lint-report.ts
    - test/unit/ci/actionPins.test.ts
    - .planning/phases/26-toolchain-esm/26-LINT-BASELINE.json
  modified:
    - .github/workflows/test.yml
    - eslint.config.mjs
    - package.json
    - package-lock.json
    - scripts/lib/requireNodeFloor.ts
    - test/unit/env/entryEnvFirst.test.ts
    - docs/DEVELOPMENT.md
    - docs/TESTING.md

key-decisions:
  - "All four action tags still point to the commits the plan lists (gh api, 2026-12-15); all four are lightweight tags, so the tag object is the commit"
  - "reportUnusedDisableDirectives: 'error' is counted under OD-4 ('unused directives are reported', SPEC R2 and NAC-05 note), not as a fourth exception; it raises the level from the default warn and turns no rule off"
  - "lint-report writes its --out file only for a sound run, so a failed run cannot become a baseline"
  - "The NAC-14 and AC-53 prohibitions carry 'verification: test', so test/unit/ci/actionPins.test.ts reads the workflow: pin form, permissions, no continue-on-error, || true or matrix, and every blocking command"

patterns-established:
  - "A new top-level script goes in ENV_FREE_SCRIPTS or ENV_ENTRIES and in requireNodeFloor's TOOLS (check-action-pins exit 2, lint-report exit 1); the smoke picks it up"

requirements-completed: [TOOL-02, TOOL-03, TOOL-05, CI-04]

coverage:
  - id: D1
    description: "Every uses: line is a 40-hex SHA with its # vX.Y.Z tag comment, each SHA the commit its tag points to; check:pins fails on any other form or an empty scan"
    requirement: CI-04
    verification:
      - kind: other
        ref: "npm run check:pins: PASS 12 uses: lines in 1 workflow file(s)"
        status: pass
      - kind: unit
        ref: "test/unit/ci/actionPins.test.ts#accepts only owner/repo@<40-hex SHA> # vX.Y.Z and ignores comment lines"
        status: pass
      - kind: other
        ref: "gh api repos/<owner>/<repo>/git/ref/tags/<tag> for the four actions (2026-12-15): each a commit object equal to the plan's SHA"
        status: pass
    human_judgment: false
  - id: D2
    description: "Top-level permissions contents: read; detect-contract-changes adds pull-requests: read with its reason; no Node matrix; every blocking step kept or replaced by its TypeScript 7 form"
    requirement: CI-04
    verification:
      - kind: unit
        ref: "test/unit/ci/actionPins.test.ts (AC-53, AC-54, NAC-14 describe block, 4 cases)"
        status: pass
      - kind: unit
        ref: "test/unit/ci/workflowLimits.test.ts and test/unit/ci/rootFileGuard.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The workflow actually runs green on GitHub: paths-filter with the read-only token, the smoke and the lint report on Linux"
    requirement: CI-04
    verification: []
    human_judgment: true
    rationale: "CI runs only on a push or pull request to main; nothing in this plan pushes. The first run is the phase's pull request (Deferred follow-up)."
  - id: D4
    description: "npm run lint covers the four folders with strictTypeChecked and the recorded exceptions, exits 0 with violations and 1 on an unsound run; the baseline is committed"
    requirement: TOOL-02
    verification:
      - kind: other
        ref: "npm run lint -- --out .planning/phases/26-toolchain-esm/26-LINT-BASELINE.json: src 92, test 643, scripts 39, dashboard/src 52 files; 8196 errors, 4 warnings, 0 fatal; exit 0"
        status: pass
      - kind: other
        ref: "eslint --print-config comparison against a preset-only config for src/main.ts, test/unit/ci/actionPins.test.ts, scripts/lint-report.ts, dashboard/src/main.tsx and test/rails/core.cjs"
        status: pass
    human_judgment: false
  - id: D5
    description: "The two new scripts are smoke entries, type-check clean, classified env-free and known to knip"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "npm run check:smoke: PASS 39 of 39 entries"
        status: pass
      - kind: unit
        ref: "test/unit/env/entryEnvFirst.test.ts"
        status: pass
      - kind: other
        ref: "npm run typecheck exit 0; npm run knip exit 0; npm run check:commits RESULT PASS"
        status: pass
    human_judgment: false

duration: 12min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 15: Pinned CI and the ESLint 10 Baseline Summary

**CI pinned to four action commits with a read-only token and new blocking steps (`check:pins`, `typecheck`, `check:smoke`, the lint report), and ESLint 10 `strictTypeChecked` over the four folders with three written exceptions, measured at 8,196 errors and 4 warnings in 826 files**

## Performance

- **Duration:** about 12 min
- **Started:** 2026-12-15T01:26:51Z
- **Completed:** 2026-12-15T01:38:15Z
- **Tasks:** 2
- **Files modified:** 12 (4 created, 8 modified)

## Accomplishments

- Every `uses:` line is pinned to a full commit SHA with its tag in a comment, and `npm run check:pins` blocks any other form.
- The workflow token is `contents: read`. Only `detect-contract-changes` adds a scope, `pull-requests: read`, with its reason.
- CI type-checks with `npm run typecheck` and runs the import smoke and the lint report. The mythril gate runs with plain `node`.
- `npm run lint` reports over `src/`, `test/`, `scripts/` and `dashboard/src`. Violations do not fail it; a crash, config error, fatal parse error or empty folder does.
- `26-LINT-BASELINE.json` holds the Phase 26 counts by rule and by file.

## Task Commits

1. **Task 1 (tracer): pinned, read-only CI with the new blocking steps** - `9628541e` (ci). Tracer gate: verify re-run on the committed tree, `check:pins` PASS, 4 test files / 20 tests pass.
2. **Task 2: ESLint 10 with strictTypeChecked, reporting only** - `6fa5db5f` (chore)

## Actions: tag, SHA and plan match

Read with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` on 2026-12-15, then each commit read with `gh api repos/<owner>/<repo>/commits/<sha>`. All four tags are lightweight (object type `commit`).

| Action | Tag | SHA | Plan's SHA | Commit |
|---|---|---|---|---|
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` | same | 2026-07-17, "prep v7.0.1 release (#2531)" |
| actions/setup-node | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` | same | 2026-12-02, "chore(deps): bump undici … (#1658)" |
| actions/setup-python | v7.1.0 | `6d4fd22b20465ccc0f7354476588e8df7c9ca0e0` | same | 2026-10-22, "Cache upgrade to 6.3.0 (#1370)" |
| dorny/paths-filter | v4.0.3 | `ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d` | same | 2026-08-05, "Update CHANGELOG.md for v4.0.3 and v3.0.4 (#327)" |

12 `uses:` lines: checkout 5, setup-node 4, setup-python 2, paths-filter 1.

## CI steps before and after

Job names are unchanged: `test`, `detect-contract-changes`, `hardhat-compile`, `slither`, `mythril`. No step has `continue-on-error`, no `|| true` was added, there is no matrix, and every job reads Node from `.nvmrc`.

**`test` job**

| # | Before | After | Blocking |
|---|---|---|---|
| 1 | `actions/checkout@v4` (fetch-depth 0) | same, pinned `@3d3c42e5… # v7.0.1` | yes / yes |
| 2 | `actions/setup-node@v4` (.nvmrc, npm cache) | same, pinned `@8fccf151… # v7.2.0` | yes / yes |
| 3 | `npm ci` | same | yes / yes |
| 4 | none | **new** Action pin gate (CI-04): `npm run check:pins` | — / yes |
| 5-7 | `test:unit`, `test:integration`, `test:realpath` | same | yes / yes |
| 8 | Recordings compared gate | same | yes / yes |
| 9 | vi.mock specifier gate | same | yes / yes |
| 10 | Real-path mock-list gate | same; comment corrected (no alias allowed since 26-10; the seeded-dashboard companion config is read too) | yes / yes |
| 11 | Signing census gate (2 commands) | same | yes / yes |
| 12 | Commit taxonomy gate | same | yes / yes |
| 13 | Ban .todo test stubs | same | yes / yes |
| 14 | Ban root-level operator-facing docs | same | yes / yes |
| 15 | TypeScript check (root): `npx tsc --noEmit` | replaced by step 18 | yes / — |
| 16 | TypeScript check (`tsconfig.bot.json`) | replaced by step 18 (the file was deleted in 8bdefcc6, 26-07, so this step would have failed) | yes / — |
| 17 | Install dashboard dependencies | same, now before the type check | yes / yes |
| 18 | TypeScript check (dashboard): `npx tsc -p dashboard/tsconfig.json` | **TypeScript check (npm run typecheck)**: TS 7 root, TS 7 dashboard, TS 6 alias root | yes / yes |
| 19 | none | **new** Import smoke (R6): `npm run check:smoke` | — / yes |
| 20 | none | **new** Lint report (R2): `npm run lint` (fails on an unsound run; violations reported) | — / yes |
| 21 | Install the contracts package | same; comment corrected (D-14: the deploy CLI imports pino, not `src/`) | yes / yes |
| 22 | TypeScript check (contracts) | same | yes / yes |

**Contract jobs**

| Job | Before | After |
|---|---|---|
| detect-contract-changes | checkout@v4, paths-filter@v3; top-level default token | both pinned; job `permissions`: `contents: read` (checkout), `pull-requests: read` (paths-filter lists the PR's files through the API) |
| hardhat-compile | checkout, setup-node, contracts `npm ci`, `npx hardhat compile` | same steps, pinned |
| slither | checkout, setup-node, setup-python, contracts `npm ci`, pinned pip installs, reports dir, `slither … --fail-medium` | same steps, pinned |
| mythril | checkout, setup-node (cache: root and contracts locks), setup-python, **root `npm ci`** (ts-node only), contracts `npm ci`, mythril install, reports and solc settings, `myth analyze`, severity gate `npx ts-node scripts/check-mythril-report.ts …` | checkout, setup-node (cache: contracts lock), setup-python, contracts `npm ci`, mythril install, reports and solc settings, `myth analyze`, severity gate `node scripts/check-mythril-report.ts …` |

The root `npm ci` in mythril was a setup step whose only purpose was ts-node; the plan removes it. The script imports only `fs`.

Other comments corrected: the header timeout note (type checks, smoke and lint report), the "PRESERVED" note (`tsc --noEmit` x4 is now `npm run typecheck` plus contracts), and the "Only mythril also installs the root" note.

## Permissions

```yaml
permissions:            # top level
  contents: read
jobs:
  detect-contract-changes:
    permissions:
      contents: read      # actions/checkout
      pull-requests: read # dorny/paths-filter lists the pull request's changed files through the GitHub API
```

No other job names permissions.

## Install and runtime lockfile

- `npm install -D -E @eslint-community/eslint-plugin-eslint-comments@4.8.1`, exit 0, no flags beyond `-D -E`. Peer range `eslint ^6 … || ^10.0.0`.
- `package.json`: one line, `"@eslint-community/eslint-plugin-eslint-comments": "4.8.1"` in devDependencies.
- `package-lock.json`: 462 → 464 entries. Added, both `dev: true`: the plugin, and `node_modules/@eslint-community/eslint-plugin-eslint-comments/node_modules/ignore` 7.0.17. `escape-string-regexp` was already present.
- **Runtime (non-dev) entries: 162 before and 162 after, sha256 `5f7c10343576f1bbe42eac3e437495cf975319191d69e2add4db0f94947ddb3a` both times, files byte-identical.**
- Two things the install printed, both checked:
  - "1 critical severity vulnerability": `npm audit` shows only `cross-spawn` 7.0.0 - 7.1.0, dev-only and transitive. It was already recorded in 26-01, 26-09 and 26-RESEARCH. It is not in the plugin's tree. Not changed here.
  - "4 packages have install scripts not yet covered by allowScripts": npm 11's notice about better-sqlite3, bufferutil, es5-ext and utf-8-validate, none of which this install changed. better-sqlite3 13.2.0 loads from `prebuilds/win32-x64.node`, dated before this plan. The smoke opened databases normally afterwards.

## Lint

`npm run lint` on the final tree (both runs gave the same counts, about 47 s):

| Folder | Files linted | Files with problems | Errors | Warnings |
|---|---|---|---|---|
| src | 92 | 68 | 916 | 4 |
| test | 643 | 527 | 5,177 | 0 |
| scripts | 39 | 38 | 1,932 | 0 |
| dashboard/src | 52 | 35 | 171 | 0 |
| **Total** | **826** | **668** | **8,196** | **4** |

0 fatal messages; no parse error and no "not found by the project service" error.

Totals by rule (errors / warnings):

| Count | Rule |
|---|---|
| 1,773 | @typescript-eslint/restrict-template-expressions |
| 1,364 | @typescript-eslint/no-non-null-assertion |
| 1,099 | @typescript-eslint/no-unsafe-member-access |
| 623 | @typescript-eslint/no-unnecessary-condition |
| 524 | @typescript-eslint/no-confusing-void-expression |
| 503 | @typescript-eslint/no-unsafe-assignment |
| 476 | @typescript-eslint/no-unnecessary-type-assertion |
| 301 | @typescript-eslint/no-unsafe-call |
| 300 | @typescript-eslint/no-explicit-any |
| 243 | @typescript-eslint/no-unsafe-argument |
| 232 | @typescript-eslint/no-unnecessary-type-conversion |
| 104 | @typescript-eslint/no-unsafe-return |
| 91 | @typescript-eslint/no-unused-vars |
| 68 | @typescript-eslint/no-base-to-string |
| 61 | @typescript-eslint/no-require-imports |
| 57 | @typescript-eslint/use-unknown-in-catch-callback-variable |
| 48 | @eslint-community/eslint-comments/require-description |
| 48 | @typescript-eslint/no-floating-promises |
| 46 | @typescript-eslint/no-dynamic-delete |
| 41 | @typescript-eslint/unbound-method |
| 31 | @typescript-eslint/no-misused-promises |
| 25 | @typescript-eslint/no-meaningless-void-operator |
| 15 | @typescript-eslint/no-unused-expressions |
| 14 | @typescript-eslint/restrict-plus-operands |
| 14 | prefer-const |
| 13 | @typescript-eslint/no-deprecated |
| 13 | @typescript-eslint/no-redundant-type-constituents |
| 11 | (unused-disable-directive) |
| 11 | @typescript-eslint/prefer-promise-reject-errors |
| 10 | @typescript-eslint/no-unnecessary-boolean-literal-compare |
| 8 | @typescript-eslint/return-await |
| 6 | @typescript-eslint/no-extraneous-class |
| 5 | @typescript-eslint/no-invalid-void-type |
| 0 / 4 | (inline-config-ignored): the four src/ disables (src/bot.ts, src/utils/honeypot/checkerContract.ts, src/utils/honeypot/sanitize.ts) that OD-4 makes inert (AC-10) |
| 4 | @typescript-eslint/await-thenable |
| 4 | @typescript-eslint/only-throw-error |
| 2 | @typescript-eslint/no-unnecessary-template-expression |
| 2 | @typescript-eslint/no-unnecessary-type-parameters |
| 1 each | no-misused-spread, no-this-alias, no-unnecessary-type-arguments, no-unsafe-class-instance-assignment, no-useless-constructor (all @typescript-eslint) |
| 1 | react-hooks/exhaustive-deps: the dashboard comment that names a plugin that is not installed (RESEARCH said to leave it) |

Notes on the counts:
- `require-description` is 48, not D-09's 79. 48 directive comments remain (test 46, scripts 1, dashboard/src 1), and each is reported once. The other 31 went with the `require()` calls that 26-02, 26-04, 26-09 and 26-10 replaced (`git log -S"eslint-disable"`).
- RESEARCH's spike estimate was 8,837 errors. The measured baseline is the number above.
- The baseline includes the two new scripts and the new test file as written. Nothing was changed to satisfy lint, `--fix` was never run, and `git diff a923b077..HEAD -- src` is empty.

**Baseline file:** `.planning/phases/26-toolchain-esm/26-LINT-BASELINE.json` (194 KB): versions (eslint 10.17.0, typescript-eslint 8.76.0, typescript 6.0.2 alias), folder file counts, totals, rules, and per file its errors, warnings and counts by rule. Keys are sorted so two baselines diff line by line.

### How `npm run lint` passes and fails (read from `scripts/lint-report.ts`)

- It spawns `node node_modules/eslint/bin/eslint.js --format json --output-file <tmp> src test scripts dashboard/src`. There is no `--fix`, and the script writes no source file.
- Fails (exit 1):
  - ESLint did not start (line 194).
  - ESLint was ended by a signal or the 20 min limit (line 195).
  - ESLint exited 2, or any status other than 0 or 1 (line 197). ESLint exits 2 on a crash, a config error or a missing path.
  - The JSON report cannot be read (line 203).
  - Any `fatal` message (lines 113, 126), which covers a parse error and a file the project service does not know.
  - A folder with zero files linted (line 125), or a linted file outside the four folders.
- Passes (exit 0, line 217) when ESLint exits 0 or 1 and none of the above happened. So violations alone, ESLint's exit 1, pass.
- `--out` is written only after that judgement (line 209), so an unsound run writes no baseline.

### `--print-config` comparison (NAC-05)

Method: a preset-only config with the same `files`, `ignores` and parser options and only `extends: [strictTypeChecked]`, placed at the repository root for the run so it resolves the same packages, then deleted. `eslint --print-config` was run with both configs for five files. Severities were normalised (`off`/`warn`/`error` to 0/1/2) and rules, linterOptions, languageOptions and plugins were compared.

| File | Differences | Classified |
|---|---|---|
| `src/main.ts` | `@typescript-eslint/require-await` 2 → 0 | OD-5 |
| | `restrict-plus-operands`: same five options plus `skipCompoundAssignments: false` | D-07, the rule's default, no effect (not an exception) |
| | linterOptions `noInlineConfig: true` added; `reportUnusedDisableDirectives` 1 → 2 | OD-4 (inline config off; unused directives reported) |
| `test/unit/ci/actionPins.test.ts`, `scripts/lint-report.ts`, `dashboard/src/main.tsx` | `require-await` 2 → 0 | OD-5 |
| | `restrict-plus-operands` + `skipCompoundAssignments: false` | D-07, no effect |
| | `reportUnusedDisableDirectives` 1 → 2 | OD-4 with D-09 (reported there as in src/) |
| | rule `@eslint-community/eslint-comments/require-description` 2 added, with its plugin | D-09 |
| `test/rails/core.cjs` | 43 typed rules 2 → 0 (await-thenable … use-unknown-in-catch-callback-variable, including restrict-plus-operands, restrict-template-expressions, return-await and require-await) | D-10 (require-await is OD-5 as well) |
| | 21 typed rules absent → 0 (rules the preset never enables, so no effect) | D-10 (`disableTypeChecked` lists them) |
| | parserOptions `projectService: false, project: false, program: null` | D-10 |
| | `require-description` added, `reportUnusedDisableDirectives` 1 → 2 | D-09, OD-4 |

Rule count for each TypeScript file: preset 103, real 103 in `src/` and 104 elsewhere (the extra one is `require-description`). Nothing else differs. `no-unsafe-argument` is `error` as in the preset (the D-05 `warn` downgrade is gone).

`reportUnusedDisableDirectives: 'error'` comes from RESEARCH's config. It raises the default level from warn and turns no rule off. I counted it under OD-4, whose SPEC text (R2 and the NAC-05 note) says "unused directives are reported".

## Checks run

| Check | Result |
|---|---|
| `npm run check:pins` (Task 1, tracer re-run, Task 2) | exit 0, `PASS 12 uses: lines in 1 workflow file(s)` |
| `vitest run --project unit test/unit/ci test/unit/env/entryEnvFirst.test.ts` (Task 1, tracer re-run, Task 2) | 4 files, 20 tests pass |
| `npm run lint` (twice; the second wrote the baseline) | exit 0, counts above, same both times |
| `npm run check:smoke` | exit 0, `PASS 39 of 39 entries passed`; ledger 40 files, `worker-start=40 env-override=40`; `scripts/check-action-pins.ts` and `scripts/lint-report.ts` each `listen=0 connect=0 databases=0 rails=full`. `src/bot.ts` shows `databases=2 (bot.db, bot.db in its temp folder)`, the seeded copy in its temp folder as at 26-11 and 26-13. |
| `npm run knip` | exit 0, nothing reported |
| `npm run check:commits` | exit 0, `RESULT PASS`, 0 violations, 1818 commits judged |
| `npm run typecheck` | exit 0 (TypeScript 7 root and dashboard, TypeScript 6 alias root) |

## Files Created/Modified

- `.github/workflows/test.yml`: pins, permissions, new steps, mythril on plain node, corrected comments
- `scripts/check-action-pins.ts`: the offline pin check (`npm run check:pins`)
- `scripts/lint-report.ts`: the lint report (`npm run lint`, `--out`)
- `eslint.config.mjs`: strictTypeChecked with the recorded exceptions and their reasons
- `test/unit/ci/actionPins.test.ts`: pin form, permissions and blocking steps read from the workflow
- `test/unit/env/entryEnvFirst.test.ts`: both new scripts in ENV_FREE_SCRIPTS
- `scripts/lib/requireNodeFloor.ts`: both new scripts in TOOLS
- `package.json`, `package-lock.json`: `check:pins`, `lint`, the plugin
- `docs/DEVELOPMENT.md`: lint section, CI and PR expectations
- `docs/TESTING.md`: CI step list
- `.planning/phases/26-toolchain-esm/26-LINT-BASELINE.json`: the Phase 26 lint baseline

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A test for the workflow's pins, permissions and blocking steps**
- **Found during:** Task 1
- **Issue:** The plan's prohibitions give NAC-14 `verification: test`, and T-26-16/T-26-17 are mitigations. The existing CI tests check only timeouts, pip pins and the root-docs guard, so nothing would catch a step later made non-blocking, a widened token or an unpinned action outside CI.
- **Fix:** `test/unit/ci/actionPins.test.ts`. It checks the checker on good and bad samples (tag, short SHA, no comment, uppercase hex, `# v7`, trailing text, local action, comment line). It checks the real workflow: 12 pinned lines, top-level `contents: read` only, one job-level block with exactly `contents: read` and `pull-requests: read`, no `continue-on-error`, `|| true`, matrix, `node-version:` or ts-node, four `.nvmrc` reads, and every blocking command. It is not a mutation check, and it runs in the plan's verify command (`test/unit/ci`).
- **Committed in:** `9628541e`, plus `npm run lint` added in `6fa5db5f`

**2. [Rule 3 - Blocking convention] Both new scripts in requireNodeFloor's TOOLS**
- **Found during:** Task 1 and Task 2
- **Issue:** `scripts/lib/requireNodeFloor.ts` is not in the plan's file list, but 26-11 set the pattern that a new top-level script is listed there, and both scripts import the floor first like the other gates.
- **Fix:** `check-action-pins` (exit 2, as the other `check-*` gates) and `lint-report` (exit 1).
- **Committed in:** `9628541e`, `6fa5db5f`

**3. [Rule 1 - Stale fact] docs/TESTING.md CI section**
- **Found during:** Task 2
- **Issue:** The section listed `actions/checkout@v4`, `actions/setup-node@v4` and only `npm ci`, `test:unit` and `test:integration`, which is false after this plan.
- **Fix:** The current step list, the pins and the read-only token. The file is not in the plan's list.
- **Committed in:** `6fa5db5f`

**4. [Rule 1 - Stale fact] D-10's file count in the config comment**
- **Found during:** Task 2
- **Issue:** D-10 (2026-12-10) counted 10 plain-JS files (9 rails, 1 realpath). Today there are 9: seven rail files under `test/rails/`, `test/realpath/triage/fixtures/launcherForwardSeam.cjs` and `scripts/in-memory-mutant-overlay.cjs`.
- **Fix:** The comment in `eslint.config.mjs` names the measured nine. The exception and its glob are unchanged.
- **Committed in:** `6fa5db5f`

---

**Total deviations:** 4 auto-fixed (1 missing critical, 1 blocking convention, 2 stale facts). **Impact:** no scope change. No rule beyond the recorded exceptions, no source change for lint, and no CI step made non-blocking.

## Issues Encountered

None beyond the two install messages diagnosed above.

## Known Stubs

None.

## Threat Flags

None. T-26-16 is mitigated by the SHA pins and the blocking `check:pins` step. T-26-17 is mitigated by `contents: read` with one named extra read scope. Both are covered by `actionPins.test.ts`.

## User Setup Required

None.

## Next Phase Readiness

For 26-16:
- **CI has not run yet.** The first run is the phase's pull request, so record it as "Deferred follow-up:" in UAT, not a plain skip. On that run, check:
  - `detect-contract-changes` lists the PR's files with the read-only token (AC-53). The PR touches `contracts/` through D-14, so the three contract jobs run too.
  - `npm run check:smoke` and `npm run lint` pass on Linux. Both were run only on Windows.
  - The mythril severity gate runs with plain `node` and no root install.
- **Smoke count is 39 entries** now (37 + `scripts/check-action-pins.ts` + `scripts/lint-report.ts`). The ledger has 40 files.
- **AC-49 ts-node search:** `test.yml` has no `ts-node` left anywhere, comments included. The remaining hits are the ones 26-12 listed.
- **Lint baseline for AC-12:** 826 files, 8,196 errors, 4 warnings, 0 fatal. The figure of 48 `require-description` hits differs from D-09's 79 for the reason above.
- **NAC-05:** the `--print-config` results are in this SUMMARY. If the verifier wants `reportUnusedDisableDirectives: 'error'` named outright, it belongs on the OD-4 row.
- **`npm audit`:** still one critical, the dev-only `cross-spawn`, recorded since 26-01.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*

## Self-Check: PASSED

- Files found: `scripts/check-action-pins.ts`, `scripts/lint-report.ts`, `test/unit/ci/actionPins.test.ts`, `26-LINT-BASELINE.json`, this SUMMARY.
- Commits on this branch: `9628541e`, `6fa5db5f`, `435e5da6`.
- The `.cjs` rule-difference counts were re-counted from the saved `--print-config` output (43 rules from 2 to 0, 21 from absent to 0, and `require-description` added) and corrected here before this check was recorded.
