---
phase: 28-lint-zero-real-path-test-quality
plan: 04
subsystem: toolchain
status: complete
tags: [lefthook, prettier, ci, npm-audit, wave-gate]
requires: [28-03]
provides:
  - lefthook 2.3.3 pre-commit hook (empty-files and format jobs)
  - pinned dev tools abitype, type-coverage, fast-check, jsdom, @testing-library/{react,dom,user-event}
  - blocking CI step "Format check (QUAL-01, CI-01 part moved from Phase 31)"
  - Phase 28 wave gate (gate/wave-gate.sh)
affects: [28-13, 28-34, 28-43, 28-44, 28-45, 28-55, every later 28 commit]
tech-stack:
  added: [lefthook 2.3.3, abitype 1.3.0, type-coverage 2.31.3, fast-check 5.0.1, jsdom 31.3.0, "@testing-library/react 16.3.3", "@testing-library/dom 10.4.2", "@testing-library/user-event 14.6.15"]
  patterns: [pre-commit checks on staged files only]
key-files:
  created:
    - lefthook.yml
    - .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh
  modified:
    - package.json
    - package-lock.json
    - scripts/check-empty-files.sh
    - docs/DEVELOPMENT.md
    - .github/workflows/test.yml
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md
decisions:
  - "The wave gate also runs the CI-blocking checks the Phase 27 gate lacked (check:pins, .todo ban, root-docs ban, contracts tsc), per CLAUDE.md's wave-gate rule"
  - "npm audit fix accepted: its only change was type-coverage-core's nested minimatch 10.2.6 -> 6.2.3 (plus that copy's two deps), the choice CONTEXT recorded"
metrics:
  duration: ~12 min
  completed: 2026-12-21
actuals:
  tokens: 18900
  tasks: 3
  commits: 4
plan_head_before: 1b61779c0bb0cc6e5371ffe282d95f981595e2be
plan_head_after: 37ba38a9fedc8d9f9a1643c655655fdd25f91a37
---

# Phase 28 Plan 04: Tooling, Hook, Format CI Step and Wave Gate Summary

lefthook 2.3.3 now refuses a staged unformatted or empty file. The eight approved dev tools are pinned exactly. cross-spawn is at 7.1.2, and both `npm audit` and `npm audit --omit=dev` report 0. CI has a blocking `npm run format:check` step, and Phase 28 has its wave gate.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 773af92c | chore(28-04): lefthook 2.3.3 pre-commit hook, format and empty-file jobs (TOOL-08) |
| 2 | e07b1a22 | chore(28-04): pinned dev tools for Phase 28; cross-spawn 7.1.2 (AC-45) |
| 2 | e7d465b1 | docs(28-04): cross-spawn deferred entries closed by 28-04 (AC-44) |
| 3 | 37ba38a9 | ci(28-04): blocking format check; Phase 28 wave gate |

## Task 1: lefthook

- `lefthook.yml` has `glob_matcher: doublestar`, `pre-commit.parallel: true`, and two jobs: `empty-files` and `format`, whose globs are copied from `format:check`. It has no eslint job (`grep -c eslint` = 0). `lefthook validate` gives "all good".
- `npm ci` in the repo installed lefthook's `pre-commit` and moved the hand-installed hook to `.git/hooks/pre-commit.old`, as Pattern 6 says.
- Commits 773af92c to 37ba38a9 all went through the new hook.

Demonstrations, run once in a scratch clone (`git clone` + `npm ci`, branch HEAD 773af92c). ANSI colours removed:

**D1, AC-16: unformatted staged `.ts` refused, file named** (HEAD unchanged afterwards)
```
│ format › exit status 1
  Checking formatting...
  [warn] src/infra/zzBad.ts
  [warn] Code style issues found in the above file. Run Prettier with --write to fix.
✗ 1 failed · 1 passed · 368ms
  ✓ empty-files  · 368ms
  ✗ format       · 216ms
```

**D2, AC-17 / D-16: half-staged file.** The staged part is `// staged formatted line` and the unstaged part is `export const   unstaged   =  2` in `src/infra/abis.ts`.
```
│ format
  Checking formatting...
  All matched files use Prettier code style!
✓ 2 passed · 877ms
[phase-28-lint-zero-real-path-test-quality 866983bd] demo half-staged
commit_exit=0
--- after: unstaged diff still present
+export const   unstaged   =  2
WORKTREE FILE UNCHANGED   (md5 of the file before and after the commit match)
 M src/infra/abis.ts
```

**D3, AC-18: docs-only commit passes**
```
✓ 1 passed · 1 skipped · 333ms
  ○ format       · no matching files
  ✓ empty-files  · 333ms
commit_exit=0
```

**D4, AC-18: staged empty file refused**
```
│ empty-files › exit status 1
  ERROR: refusing to commit 1 empty file(s):
    - docs/zzEmpty.md
✗ 1 failed · 1 skipped · 365ms
  ○ format       · no matching files
  ✗ empty-files  · 365ms
commit_exit=1
```

**D5, AC-19: the D1 refusal from PowerShell on the default Node**
```
v24.18.0
│ format › exit status 1
  [warn] src/infra/zzBad.ts
  [warn] Code style issues found in the above file. Run Prettier with --write to fix.
✗ 1 failed · 1 passed · 379ms
commit_exit=1
```

The fresh clone's `npm ci` installed only `pre-commit`, with no `core.hooksPath` set (AC-19). `docs/DEVELOPMENT.md` step 2 names `npx lefthook install` for a clone where the hook did not install.

## Task 2: pinned installs and the audit

- devDependencies are pinned exactly: abitype 1.3.0, type-coverage 2.31.3, lefthook 2.3.3, fast-check 5.0.1, jsdom 31.3.0, @testing-library/react 16.3.3, @testing-library/dom 10.4.2 and @testing-library/user-event 14.6.15. The plan's node pin check passes.
- npm installed the peers of @testing-library/react as **react 19.3.1 and react-dom 19.3.1**. Their major version, 19, matches the dashboard's React (`dashboard/package.json` `^19.1.0`; 19.2.4 installed there).
- `npm update cross-spawn` changed only the lockfile. `npm ls cross-spawn --all` now shows `eslint@10.17.0 └── cross-spawn@7.1.2` and no 7.0.x entry.
- After the installs, `npm audit` listed one moderate advisory: minimatch 10.2.6 under `type-coverage-core`. I ran `npm audit fix` and diffed the lockfile. The only change was `node_modules/type-coverage-core/node_modules/minimatch` going from 10.2.6 to 6.2.3 (inside type-coverage-core's `6 || 7 || 8 || 9 || 10` range), plus that copy's own `brace-expansion` 2.1.8 and `balanced-match` 1.0.2. package.json did not change. This is the choice CONTEXT recorded.
- `npm audit` reports "found 0 vulnerabilities", and so does `npm audit --omit=dev`. The plan's whole `<automated>` verify returned exit 0.
- Both cross-spawn entries in the Phase 27 `deferred-items.md` are marked "Closed by 28-04 (e07b1a22)".

## Task 3: format CI step and wave gate

- `.github/workflows/test.yml` has a new step, "Format check (QUAL-01, CI-01 part moved from Phase 31)", running `npm run format:check`. It sits after Import smoke, has no error-tolerance key (`grep -c continue-on-error` = 0), and its comment names what fails it. `npm run check:pins` passes (12 uses: lines). The CI list in DEVELOPMENT.md names the step.
- **AC-38 nothing-to-check demonstration:**
  ```
  $ node node_modules/prettier/bin/prettier.cjs --check "nomatch/**/*.ts"
  Checking formatting...
  [error] No files matching the pattern were found: "nomatch/**/*.ts".
  All matched files use Prettier code style!
  exit=2
  ```
- `gate/wave-gate.sh` was copied from Phase 27, with a new header and usage line (`<W1|W2|W3|W4|W4R> <outdir> [node dir]`; run by 28-13, 28-34, 28-45 and 28-55).
  - **Kept:** every step the plan lists.
  - **Dropped:** the invariant-baseline step and `check-restructure-commit`. `grep -c check-restructure-commit` = 0.
  - **Added:** `npm run lint`; `npm run check:type-coverage`, which records exit null until package.json defines it; coverage on the suite run at W4/W4R; and `check-coverage-floors.ts` at W4/W4R, which records exit null until the script exists.
  - **GATE-RESULT.json keys:** wave, head, node, started, finished, steps, suite, census and gate_fail.
- Checks run: `bash -n` passes, and a run with no arguments exits 2 with `GATE_FAIL=1`. The plan's `<automated>` verify returned VERIFY_OK. Per the plan, I did not run the gate itself; 28-13 runs it.

## Checks run

- Task 1: `lefthook validate` "all good". The hook is installed and calls lefthook. `bash -n scripts/check-empty-files.sh` passes. `npm run typecheck` exits 0.
- Task 2: the plan's automated verify returns 0, and `npm audit` and `npm audit --omit=dev` both report 0.
- Task 3: the plan's automated verify returns 0, `npm run check:pins` passes, and `npm run typecheck` exits 0 after the installs.
- ESLint: none of the changed files is in the lint globs. They are JSON, YAML, shell and markdown files.

## Deviations from Plan

1. **[Rule 2, CLAUDE.md] Four CI-blocking checks added to the wave gate.** CLAUDE.md says a wave gate runs "the checks CI blocks on (so a push does not fail late)". The Phase 27 gate did not run `npm run check:pins`, the `.todo` test-stub ban, the root-level docs ban, or `tsc --noEmit` in `contracts/`, and all four block in `test.yml`. Each one is now a single step that copies its CI command. File: gate/wave-gate.sh. Commit 37ba38a9.
2. **Not carried from the Phase 27 gate:** the phase24 register stage with its compiler probe, `npm run knip`, and `npm run check:cycles`. The plan's Keep list leaves all three out, and none of them is a CI step. knip as a blocking gate belongs to Phase 31 (CONTEXT/SPEC). check:sizes now runs at every wave, because the Keep list names it with no wave limit and CI runs it on every push.
3. **Task 2 took two commits.** AC-44 asks for "Closed by 28-04 (<sha>)", and a commit cannot contain its own SHA. So the package commit (e07b1a22) came first, then a `docs(28-04)` commit that marks the two entries with that SHA.
4. **Removed `.git/hooks/prepare-commit-msg`.** It was a leftover I created: the first `npm install lefthook` ran before `lefthook.yml` existed, so lefthook wrote its default config and installed this hook. A fresh clone does not get it (D5 clone). The file was untracked and local only.

## Findings registered

None. No S0/S1 issue came up, no rail changed, and nothing changes trading behavior.

## Threat model

- T-28-SC: every pin is exact. `npm audit` and `npm audit --omit=dev` both report 0.
- T-28-05: lefthook's postinstall ran only its own binary install.
- T-28-06: D2 shows lefthook restores the unstaged edit.

## Self-Check: PASSED

- FOUND: lefthook.yml
- FOUND: .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh
- FOUND: 773af92c, e07b1a22, e7d465b1 and 37ba38a9, all ancestors of HEAD
