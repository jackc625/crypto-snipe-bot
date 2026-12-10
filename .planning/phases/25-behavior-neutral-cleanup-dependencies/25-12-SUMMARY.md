---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 12
subsystem: infra
tags: [prettier, prettier-plugin-tailwindcss, knip, dependency-cruiser, formatting, git-blame-ignore-revs]
requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 renormalize (.gitattributes eol=lf, working tree all LF, Fixes: AUD-OD21-001 at 6cb4be82); 25-09/25-10 contracts relocation (no root hardhat.config.ts or ignition/, so contracts/ is simply excluded)"
provides:
  - "root devDependencies prettier 3.10.2, prettier-plugin-tailwindcss 0.8.1, knip 6.55.0, dependency-cruiser 18.9.1 (exact pins)"
  - ".prettierrc.json (printWidth 160, tabWidth 4, singleQuote, trailingComma all, endOfLine lf; dashboard/src override tabWidth 2 + Tailwind plugin with tailwindStylesheet ./dashboard/src/index.css)"
  - ".prettierignore with the AC-06 exclusions"
  - "npm scripts format / format:check over src, scripts, test, root *.{ts,mjs,cjs}, dashboard/src"
  - "the one fmt: commit 20a90da8 (651 files, 42 under dashboard/src)"
  - ".git-blame-ignore-revs listing 20a90da8b3a1e384850328b005fe99924a7feb46"
affects: [25-13, 25-14, 25-21, 25-26, every later plan that edits formatted code (must keep format:check green), phase-29 HYG-03]
actuals:
  tokens: 1525000
  tasks: 3
  commits: 4
plan_head_before: afda82945231bced65246e9ac2e0c48822a4e2ee
plan_head_after: 00040bdc3df7436cbc75bd105a22e888227bb774
tech-stack:
  added: [prettier 3.10.2, prettier-plugin-tailwindcss 0.8.1, knip 6.55.0, dependency-cruiser 18.9.1]
  patterns:
    - "Formatting: npm run format / format:check with explicit globs; Markdown, YAML and JSON are out of scope"
    - "Dashboard source pins match Tailwind classes order-independently and object keys quoted or bare"
key-files:
  created:
    - .prettierrc.json
    - .prettierignore
    - .git-blame-ignore-revs
  modified:
    - package.json
    - package-lock.json
    - test/unit/dashboard/pauseBanner.test.ts
    - test/unit/dashboard/anti-rug/displayComponents.test.ts
    - "src/, scripts/, test/, dashboard/src/, vitest.config.ts, eslint.config.mjs (formatting only, in 20a90da8)"
key-decisions:
  - "knip installed at 6.55.0, not the planned 6.54.0: the plan says take the newest release at execution time; 6.55.0 was published 2026-12-09 by the same maintainer from github.com/webpro-nl/knip, with no install scripts; D-12 approved knip by name"
  - ".prettierignore also lists ignition/ (RESEARCH Pattern 5 and AC-06 name it); the path no longer exists at the root after 25-09, so the entry is defensive only"
  - "The fmt: commit holds the converged Prettier result: four test files needed a second pass (long member chains), so format:check passes and a re-run of format changes nothing"
patterns-established:
  - "Source-text tests on dashboard files must not depend on Tailwind class order or on optional quotes around object keys"
requirements-completed: [CLEAN-01]
coverage:
  - id: D1
    description: "Four dev tools installed exact-pinned with the D-12 approval in the install commit body; Prettier configured for root code and dashboard/src (Tailwind plugin, tailwindStylesheet); format / format:check scripts; dry run lists files with no error"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 1 <automated> (node manifest/config check, dashboard tailwindcss present, prettier --list-different: 650 files, empty stderr) exit 0"
        status: pass
    human_judgment: false
  - id: D2
    description: "Exactly one fmt: commit (20a90da8) formats the configured scope including dashboard/src, touches no AC-06 excluded path, and leaves format:check green and format idempotent (AC-05 first half, AC-06, AC-07 first half, AC-08)"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 2 <automated> (format:check, re-run format then empty git status, excluded-path count 0, dashboard/src count 42, one ^fmt subject in history) exit 0"
        status: pass
      - kind: unit
        ref: "63 non-fork source-text test files on the formatted tree (unit/integration/realpath); 63/63 after the two pin fixes; tsc --noEmit x3 exit 0; check:census, check:vi-mock, check:realpath-mocks exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: ".git-blame-ignore-revs lists the fmt: SHA as a whole line; the renormalize commit is an ancestor of the fmt: commit (AC-05, AC-53 part)"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 3 <automated> (grep -qx fmt SHA in .git-blame-ignore-revs; merge-base --is-ancestor 6cb4be82 20a90da8) exit 0"
        status: pass
    human_judgment: false
duration: 13min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 12: Prettier, the One fmt: Commit and Blame-Ignore Summary

**Prettier 3.10.2 and the Tailwind plugin now cover root code (width 160, 4-space indent, single quotes) and dashboard/src (2-space indent, Tailwind v4 class order). One `fmt:` commit, 20a90da8, reformatted 651 files and is listed in .git-blame-ignore-revs. knip 6.55.0 and dependency-cruiser 18.9.1 are installed for the later gate plans.**

## Performance

- **Duration:** 13 min
- **Started:** 2026-12-09T17:54:30Z
- **Completed:** 2026-12-09T18:07:47Z
- **Tasks:** 3
- **Files modified:** 656 (651 in the fmt: commit, plus package.json, package-lock.json, .prettierrc.json, .prettierignore, .git-blame-ignore-revs)

## Accomplishments

- Four dev tools are exact-pinned. The install commit body records the D-12 approval, the knip version change and the lockfile side effects.
- `.prettierrc.json`, `.prettierignore` and the `format` / `format:check` scripts are in place. The dry run listed 650 files, 42 of them under dashboard/src, with no plugin or parse error.
- One `fmt: apply Prettier to root code and dashboard/src` commit (+40,997 / −25,079 lines). It touches nothing under contracts/, .planning/, the recordings or fixtures, no JSON file, no lockfile, nothing under data/ and no env file.
- `.git-blame-ignore-revs` holds the fmt: SHA. Turn it on locally with `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Task Commits

1. **Task 1 (tracer): install the tools and configure Prettier**: `aee2721c` (chore: tools), `2bdb6975` (chore: config and scripts)
2. **Task 2: the one fmt: commit**: `20a90da8` (fmt)
3. **Task 3: .git-blame-ignore-revs**: `00040bdc` (chore)

## Files Created/Modified

- `.prettierrc.json`: root style plus the dashboard/src override (tabWidth 2, prettier-plugin-tailwindcss, tailwindStylesheet ./dashboard/src/index.css)
- `.prettierignore`: contracts/, ignition/, .planning/, test/fork/fixtures/, test/realpath/recordings/, test/fixtures/, data/, env files, every package-lock.json, dashboard/dist/
- `.git-blame-ignore-revs`: a comment line, then the fmt: SHA
- `package.json` / `package-lock.json`: four devDependencies and the two scripts
- `test/unit/dashboard/pauseBanner.test.ts`: Test 6 checks that `bg-accent` and `text-white` sit in one class string, in either order
- `test/unit/dashboard/anti-rug/displayComponents.test.ts`: Test 15 checks each state as a stateStyles map key, quoted or bare
- Everything else in 20a90da8 is formatting only

## Decisions Made

- **knip 6.55.0 instead of the planned 6.54.0.** The plan says to take the newest release at execution time. 6.55.0 came out on 2026-12-09 from the same maintainer and the same official repo, with no install scripts. D-12 approved knip by name.
- **`ignition/` added to .prettierignore.** RESEARCH Pattern 5 and AC-06 both name it. The folder has not existed at the root since 25-09, so the entry has no effect today.
- **Width 160**, as the plan set it under CONTEXT discretion (RESEARCH Open Question 2).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Prettier needed a second pass on four files**
- **Found during:** Task 2
- **Issue:** Right after `npm run format`, `format:check` still flagged four test files (`test/fork/phase24/production-sell-replay.fork.test.ts`, `test/realpath/buyIntentKillPoints.test.ts`, `test/realpath/triage/AUD-EXIT-013.test.ts`, `test/unit/mevStrategies/gasMultiplier.test.ts`). Prettier sometimes takes two passes to settle long member chains and broken function signatures. Without the fix, AC-07 (check passes, and a re-run changes nothing) would fail.
- **Fix:** Ran Prettier on those four files once more. The second pass converged, and the fmt: commit holds that result.
- **Verification:** `format:check` exit 0, root `tsc` exit 0. Task 2's verify then ran `format` again and git status stayed empty.
- **Committed in:** 20a90da8

**2. [Rule 1 - Bug, planned by Pitfall 1] Two dashboard source-text pins broke**
- **Found during:** Task 2 (source-text test run)
- **Issue:** The Tailwind plugin reordered the Resume button classes (`rounded bg-accent px-4 py-2 text-sm text-white`), so `toContain('bg-accent text-white')` failed. Prettier's default quote rule dropped the quotes from the `live`, `halted` and `unmonitored` stateStyles keys, so `toContain("'live'")` failed.
- **Fix:** Rewrote both checks so they no longer depend on class order or optional key quotes, without weakening them. Test 15 now also requires each state to be an actual map key (`key: {`). Both fixes are inside the fmt: commit, and its body lists them.
- **Verification:** Both files pass, 55/55 tests.
- **Committed in:** 20a90da8

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 planned pin fix)
**Impact on plan:** Both were needed for AC-07 and for the tests to pass. No scope creep, and no logic changed.

## Issues Encountered

- **Lockfile side effects of the install.** npm deduped some existing packages for the new tools, and every bump stays inside its declared range. Three prod-tree transitives moved: hasown 2.0.2 → 2.0.4 (axios/form-data), tslib 2.8.1 → 2.9.1 (telegram/async-mutex) and semver 7.7.4 → 7.8.6 (node-abi, used only when better-sqlite3 installs). Several dev-tree transitives moved too: acorn, acorn-walk, picomatch, tinyexec, @napi-rs/wasm-runtime, @tybys/wasm-util and @emnapi/wasi-threads. The install commit body records all of them. better-sqlite3's existing binding still loads. The W2 gate (25-13) runs the full suite on this lock, and 25-25 regenerates the lock anyway.
- **npm `allow-scripts` warning** for better-sqlite3, bufferutil, es5-ext and utf-8-validate. 25-10 saw the same warning. It is not from this plan, because none of the four new tools has install scripts.
- **D-STOP-THE-LINE check:** across `afda8294..00040bdc`, `git diff --name-only -- contracts test/realpath/recordings test/fork/fixtures test/fixtures` is empty. No recording, Ignition record or contract changed. The fmt: commit is formatting plus the two pin fixes.
- **For Phase 29 (HYG-03): `scripts/red-proof-conversions.ts` has stale exact `find:` strings.** No test runs these historical red-proof tools. Of the 67 `find:` rows, 14 no longer match their target file: 2 were already stale before this plan, and 12 went stale because of the formatting. They are in src/bot.ts, src/config.ts, src/exitEngine.ts and src/utils/tokenSafety.ts. Per the plan they are left as they are. HYG-03 should regenerate or retire them.

## Known Stubs

None.

## User Setup Required

None. To make `git blame` skip the formatting commit locally, run `git config blame.ignoreRevsFile .git-blame-ignore-revs` (optional; GitHub reads the file on its own).

## Next Phase Readiness

- 25-13 (W2 gate) can run the full suite and `npm run format:check` (AC-07 second half at phase end).
- From now on, every plan that edits files in scope must keep `format:check` green. Run `npm run format` before committing.
- knip and dependency-cruiser are installed. Their configs and scripts (`npm run knip`, `npm run check:cycles`) belong to the later plans that own R3/R4.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: .prettierrc.json, .prettierignore, .git-blame-ignore-revs, this SUMMARY
- FOUND commits (ancestors of HEAD): `aee2721c`, `2bdb6975`, `20a90da8`, `00040bdc`
- Task 1, 2 and 3 `<automated>` verifies each exit 0 as written. Plan-level `<verification>` is task verifies only (D-02).
- Stub scan over the plan diff (config files and the two test edits): none.
