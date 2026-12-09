---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 04
subsystem: tooling
tags: [git-hook, bash, hygiene, self-test, railed-child, HYG-01]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 (wave 1 dependency): phase rules and pathspec-commit protocol in force"
provides:
  - "scripts/check-empty-files.sh judges the staged blob (git cat-file -s :<path>) from the repo root, NUL-delimited names, fails closed when the staged listing fails"
  - "scripts/check-empty-files-selftest.ts: throwaway-repo self-test, six cases, PASS/FAIL per case, SELFTEST PASS"
  - "test/unit/checkEmptyFiles.test.ts: railed-child wrapper (AC-26)"
affects: [25-08 (records AUD-SCRIPTS-010 fixed with fix commit 0c9eb281), phase-31 CI gates (if the hook becomes a CI step)]

actuals:
  tokens: 3700
  tasks: 2
  commits: 2
plan_head_before: d70ebc18fa313f7d5f23e00e088d3e4a8504fac8
plan_head_after: 0c9eb281232a5f99f3d4c2eb64dba727f992ec74

tech-stack:
  added: []
  patterns:
    - "Script self-test that spawns git/bash lives in scripts/ and is run from test/ as a railed child (git may only be started from scripts/)"
    - "On Windows a self-test runs Git for Windows' bash found next to `git --exec-path`, never a bare `bash` (System32 WSL launcher)"

key-files:
  created:
    - scripts/check-empty-files-selftest.ts
    - test/unit/checkEmptyFiles.test.ts
  modified:
    - scripts/check-empty-files.sh

key-decisions:
  - "25-04: check-empty-files.sh refuses the commit when `git diff --cached --name-only -z` itself fails (it passed unchecked before); a staged entry with no blob size here (a submodule commit) is skipped as not a file"
  - "25-04: the self-test runs Git for Windows' bash located from `git --exec-path` (a bare `bash` can resolve to the WSL launcher and test nothing git runs); it refuses (exit 2) if none is found"

patterns-established:
  - "Throwaway repo per case under os.tmpdir(), GIT_* stripped, GIT_CONFIG_NOSYSTEM + empty GIT_CONFIG_GLOBAL, removed in finally"

requirements-completed: [HYG-01]

coverage:
  - id: D1
    description: "check-empty-files.sh reports a file staged empty with a non-empty working copy, and gives the same report from a subfolder (AC-26)"
    requirement: HYG-01
    verification:
      - kind: unit
        ref: "test/unit/checkEmptyFiles.test.ts#every self-test case passes on throwaway repos"
        status: pass
    human_judgment: false
  - id: D2
    description: "A file staged non-empty with an emptied working copy passes; .gitkeep, .keep and .gitignore stay allowed empty; names with spaces or non-ASCII letters are checked by their real name"
    requirement: HYG-01
    verification:
      - kind: unit
        ref: "test/unit/checkEmptyFiles.test.ts#every self-test case passes on throwaway repos"
        status: pass
    human_judgment: false
  - id: D3
    description: "RED shown on the unfixed script before the fix: self-test exit 1 with FAIL (a), (b), (c) and PASS (d) (test(25-04) commit 18e1560f precedes fix 0c9eb281, which ends Fixes: AUD-SCRIPTS-010)"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "Task 1 <verify> command (self-test on 18e1560f: rc=1, FAIL (a)/(b)/(c), PASS (d), test(25-04) commit present)"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 04: Staged-Blob Empty-File Check Summary

**check-empty-files.sh now sizes the staged blob with `git cat-file -s ":$f"` from the repo root, reads names NUL-delimited and fails closed on a failed listing, proven RED-then-GREEN by a six-case throwaway-repo self-test run as a railed child (AUD-SCRIPTS-010, AC-26).**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-09T07:32:47Z
- **Completed:** 2026-12-09T07:37:27Z
- **Tasks:** 2 of 2
- **Files modified:** 3 (2 created, 1 modified)

## Accomplishments

- The empty-file check judges what will be committed. A file staged empty is refused even when its working copy has content. A file staged with content passes even after its working copy is emptied. A run from a subfolder prints the same report as a run from the root.
- File names arrive NUL-delimited, so a name with a space, newline or non-ASCII letter is checked under its real name. Before, git's quoted form (`"caf\303\251..."`) failed `[ -f ]` and the file was silently skipped.
- If the staged-file listing itself fails, the commit is now refused rather than passed unchecked.
- A self-test (`scripts/check-empty-files-selftest.ts`) builds one temp repo per case and runs the real script with Git for Windows' bash. Its unit wrapper (`test/unit/checkEmptyFiles.test.ts`) runs it through `spawnRailedChild`.

## Task Commits

1. **Task 1 (tracer): RED: the staged-blob self-test fails on today's script**: `18e1560f` (test)
2. **Task 2: GREEN: check the staged blob from the repo root**: `0c9eb281` (fix, ends `Fixes: AUD-SCRIPTS-010`)

**Plan metadata:** recorded in the docs(25-04) commit that adds this file.

## TDD Record

- **RED (Task 1, commit 18e1560f).** On the unfixed script the self-test exited 1:
  - (a) FAIL: exit 0, nothing reported. It sized the non-empty working copy.
  - (b) FAIL: exit 0 from both the root and `sub/`.
  - (c) FAIL: exit 1, reporting `full.txt`. It sized the emptied working copy.
  - (d) PASS.
  - (e) FAIL: exit 0. From `sub/`, `[ -f blank.txt ]` is false, so the file was skipped.
  - (f) FAIL: exit 0. The quotePath-quoted name was skipped.

  The plan's Task 1 `<verify>` passed (rc 1, FAIL (a)/(b)/(c), PASS (d), commit present). The tracer gate re-ran it and it passed again.
  - **Semantic assessment:** each failure is the real script's exit code on the planned assertion, for the defect named in AUD-SCRIPTS-010. There were no setup, import or crash faults. The allowlist case (d) passing shows the harness itself works.
  - **Vitest run.** The wrapper (`--reporter=tap-flat`) ran 1 test and failed it on its `expect(result.status).toBe(0)` assertion (actual 1), with all five FAIL lines in the message.
  - **Classifier.** `gsd-tools check tdd-red-evidence` returned INVALID_RED `invalid_record` (report_errors "Non-TAP data in report" and "Malformed TAP"), because vitest's tap-flat reporter writes a multi-line assertion message without indenting it. Its own parse still found tests 1, fail 1, with the failing test equal to the target. This plan is `type: execute` and `tdd_mode` is false, so the classifier is not this plan's gate; the plan's machine RED check (the Task 1 verify) is. The record is kept, git-ignored, under `.gsd/tdd-evidence/25-04/`.
- **GREEN (Task 2, commit 0c9eb281).** `test/unit/checkEmptyFiles.test.ts` passed (1/1, SELFTEST PASS, all six cases PASS). The rails ledger shows only `worker-start` 4, with 0 non-loopback and 0 telegram events. No temp folders were left behind.
- **REFACTOR:** none needed.

## Files Created/Modified

- `scripts/check-empty-files.sh`: the fix. It cds to the repo root, reads names NUL-delimited into a temp list, refuses if the listing fails, and sizes each path with `git cat-file -s ":$f"`. Header, install notes, ALLOW_REGEX, report text and exit codes are unchanged.
- `scripts/check-empty-files-selftest.ts`: the self-test, six cases. It uses Node built-ins only (no dotenv, no src/ import).
- `test/unit/checkEmptyFiles.test.ts`: the railed-child wrapper. Child timeout 120 s, test timeout 130 s; one run alone takes about 9 s.

## Decisions Made

- **Fail closed on a failed listing.** The old `mapfile < <(git diff ...)` ignored git's exit status, so a broken index meant exit 0, a guard that does not guard (the finding's own words). The new script writes the NUL list to a `mktemp` file and refuses if `git diff` fails. Outside a repo, `cd ""` already refuses (bash 5.3: "null directory"), so a run there exits 1.
- **Submodule entries are skipped.** `git cat-file -s` errors are discarded and the path skipped. A staged gitlink (a submodule commit) has no object in this repo and is not a file, which matches the old `[ -f ]` skip for directories.
- **Git for Windows bash.** The self-test locates bash from `git --exec-path` (`<git root>/usr/bin/bash.exe`) on Windows. A bare `bash` can resolve to System32's WSL launcher, which would test Linux paths and not the hook git runs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Two extra self-test cases (e) and (f), and the three allowlisted names in (d)**
- **Found during:** Task 1
- **Issue:** On today's script, case (b) as written fails because of the working-copy bug alone, so the "silently passes when run from a subfolder" half of AUD-SCRIPTS-010 was never shown failing by itself. The plan's threat T-25-09 (names with spaces or newlines, NUL-delimited) had no test. The must-have truth names `.gitkeep`, `.keep` and `.gitignore`, but case (d) covered only `.gitkeep`.
- **Fix:**
  - Case (e): a file empty in both the index and the working copy, run from `sub/`, must exit 1. It fails today only because of the subfolder skip.
  - Case (f): `odd dir/café note.txt` staged empty must be reported under its real name. It fails today because of quotePath quoting.
  - Case (d) now stages all three allowlisted names.
  - Case (b) also runs from the root and requires the two reports to match byte for byte.
- **Files modified:** scripts/check-empty-files-selftest.ts, test/unit/checkEmptyFiles.test.ts
- **Verification:** RED on the unfixed script, GREEN after the fix. The plan's verify greps are unaffected.
- **Committed in:** 18e1560f

**2. [Rule 2 - Missing critical] The staged listing fails closed**
- **Found during:** Task 2
- **Issue:** The plan's core lines (`done < <(git diff ...)`) keep the old behaviour of ignoring git's exit status, so a git failure meant exit 0.
- **Fix:** List into a `mktemp` file, cleaned up by an EXIT trap. A failed `git diff` prints an ERROR and exits 1.
- **Files modified:** scripts/check-empty-files.sh
- **Verification:** `bash -n` passes. The unit test passes.
- **Committed in:** 0c9eb281

---

**Total deviations:** 2 auto-fixed (both Rule 2).
**Impact on plan:** both strengthen the guard and its proof within the plan's own files. No scope creep. No src/, recording, contract or Ignition file was touched, so there was no D-STOP-THE-LINE trigger.

## Issues Encountered

- The TDD RED classifier rejected vitest tap-flat's multi-line assertion message as malformed TAP; see the TDD Record. I made no extra run to satisfy it (test-run economy, D-61/D-68). The plan's own machine RED check passed.

## User Setup Required

None. The hook is still installed by hand, once per clone (header INSTALL note). Running it in CI is a Phase 31 question (the finding's recommendation).

## Next Phase Readiness

- AUD-SCRIPTS-010 is fixed by `0c9eb281` (exact line `Fixes: AUD-SCRIPTS-010`). Plan 25-08 records it with `set-triage.ts --id AUD-SCRIPTS-010 --phase 25 --outcome fixed --fix-commit 0c9eb281232a5f99f3d4c2eb64dba727f992ec74`.
- `test/unit/checkEmptyFiles.test.ts` joins the unit project, so the 25-08 gate run picks it up.

## Self-Check: PASSED

- FOUND: scripts/check-empty-files-selftest.ts, test/unit/checkEmptyFiles.test.ts, scripts/check-empty-files.sh
- FOUND: 18e1560f, 0c9eb281 (both ancestors of HEAD; `check evaluation-scope --plan 25-04 --commits-only` resolves both)
- Acceptance re-run: the unit test passes; `git cat-file -s` appears once (EXPECT ==1); line 33 is `cd "$(git rev-parse --show-toplevel)" || exit 1`; the commit carries `Fixes: AUD-SCRIPTS-010`

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
