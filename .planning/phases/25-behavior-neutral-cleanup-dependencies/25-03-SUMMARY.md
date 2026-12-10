---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 03
subsystem: infra
tags: [hyg-01, repo-junk-sweep, backup-state, gitignore, aud-root-005, protected-files]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01: the Ignition hash check (IGNITION OK 10) re-run by the sweep"
provides:
  - "scripts/backup-state.ts: a root .bot-state.json.bak is optional (copied and hashed when it is a regular file, ABSENT when missing, refused when it is a directory, link or anything else)"
  - "test/integration/fixtures/tempRepo.ts exports CHAIN1_JOURNAL_REL ('ignition/deployments/chain-1/journal.jsonl'); 25-10 moves the record path through this one constant"
  - ".DS_Store and the four .idea/ files untracked (still on disk, still ignored); AUD-ROOT-005 fixed"
  - ".bot-state.json.bak and cookies.txt moved to C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-hyg01/ with matching sha256"
  - "25-HYG01-SWEEP.json: relocated files and hashes, untracked paths, worktree check, Ignition result, protected_check SWEEP-UNTOUCHED"
affects: [25-10, 25-22, db-upgrade, backup-state]

actuals:
  tokens: 4914
  tasks: 3
  commits: 5
plan_head_before: eaed0081337ca8126aeed2330fb396d24139bed3
plan_head_after: 435671d7ede15dbe424dc20c89481ad59b129ed2

tech-stack:
  added: []
  patterns:
    - "backup-state: a file that may be missing goes in ALLOWED_ABSENT (copied when a regular file, listed ABSENT when missing); anything else at that path still refuses the backup"
    - "A test that needs backup-state to fail removes a FIXED_REQUIRED file (the chain-1 Ignition journal) through the path constant tempRepo.ts exports"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-HYG01-SWEEP.json
  modified:
    - scripts/backup-state.ts
    - test/integration/fixtures/tempRepo.ts
    - test/integration/dbUpgrade.test.ts
    - README.md
    - ".DS_Store, .idea/.gitignore, .idea/crypto-snipe-bot.iml, .idea/modules.xml, .idea/vcs.xml (removed from the index only)"

key-decisions:
  - "backup-state.ts: .bot-state.json.bak moves from FIXED_REQUIRED to ALLOWED_ABSENT; a directory, link or other non-file at that path still refuses the backup, so AUD-SCRIPTS-016's directory case keeps failing at the backup first"
  - "dbUpgrade.test.ts 'a failed backup leaves the database untouched' now forces the failure by removing the chain-1 Ignition journal (FIXED_REQUIRED) through CHAIN1_JOURNAL_REL; every assertion kept"
  - "The backup folder stays 2026-12-08-hyg01 for the whole plan (named when Task 1 ran) although the sweep ran on 2026-12-09"
  - "AC-23's after-hash was run by the orchestrator at the operator's request (the plan's exact one-liner, same folder, output only to protected-after.sha256); recorded as such in protected_check, not as an operator run"

patterns-established:
  - "Stale root files leave the repo by cp -p into the operator's backups folder, sha256 of copy checked against source, then removed; contents never printed"

requirements-completed: [HYG-01]

coverage:
  - id: D1
    description: "backup-state.ts no longer requires the root .bot-state.json.bak: copied when a regular file, ABSENT when missing, refused when a non-file; db-upgrade (which spawns it) no longer refuses once the file is gone"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js scripts/backup-state.ts --self-check -> SELF-CHECK PASSED: 15/15 cases (new cases m absent, n directory, o link/junction)"
        status: pass
      - kind: other
        ref: "backup-state.ts --verify C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-2 -> VERIFY OK folder 17/17 and VERIFY OK archive (an archive holding the .bak still verifies)"
        status: pass
      - kind: integration
        ref: "test/integration/dbUpgrade.test.ts (failed-backup case now triggered by the removed chain-1 journal), run by the Task 2 executor at 90ce32ea"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-SCRIPTS-016.test.ts (realpath project), run by the Task 2 executor at 90ce32ea"
        status: pass
      - kind: other
        ref: "grep: dbUpgrade.test.ts reads CHAIN1_JOURNAL_REL and has 0 rmSync of .bot-state.json.bak (re-run at close-out)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-20: .DS_Store and the four .idea/ files are untracked and still ignored (AUD-ROOT-005)"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "git ls-files -- .DS_Store .idea is empty; git check-ignore -q .DS_Store and .idea/vcs.xml exit 0; commit a72aff60 ends 'Fixes: AUD-ROOT-005' (re-run at close-out)"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-21: .bot-state.json.bak (89 B) and cookies.txt (226 B) copied to 2026-12-08-hyg01 with sha256 recorded and matching, then removed from the repo root"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "sha256sum of both copies in 2026-12-08-hyg01 equals 25-HYG01-SWEEP.json copied[].sha256; test ! -e at the repo root for both; Task 2 verify 2 node check (re-run at close-out)"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-22: worktree check: .claude/worktrees/ is empty, git worktree list shows only the main checkout, no agent-* worktree, nothing removed"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "ls .claude/worktrees/ and git worktree list by the Task 2 executor, recorded in 25-HYG01-SWEEP.json worktrees"
        status: pass
    human_judgment: false
  - id: D5
    description: "AC-23: data/ and .env* unchanged by the sweep (SWEEP-UNTOUCHED) and the Ignition record still equals the 2026-12-08-2 manifest (IGNITION OK 10)"
    requirement: HYG-01
    verification:
      - kind: manual_procedural
        ref: "Task 3 one-liner (find data + sha256sum .env* > protected-after.sha256 && cmp with protected-before.sha256 && echo SWEEP-UNTOUCHED), run by the orchestrator at the operator's request, printed SWEEP-UNTOUCHED at 2026-12-09T06:15:23Z"
        status: pass
      - kind: other
        ref: "25-01 Ignition hash check re-run by the Task 2 executor -> IGNITION OK 10"
        status: pass
    human_judgment: true
    rationale: "The two hash files cover data/ and .env*, which no agent may open, so no agent can re-check the comparison; the result rests on the printed SWEEP-UNTOUCHED line, and the after-hash was run by the orchestrator, not the operator. The operator can confirm with: cmp C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-hyg01/protected-before.sha256 C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-hyg01/protected-after.sha256 && echo SAME"

duration: 35min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 03: HYG-01 Repo Junk Sweep Summary

**The repo junk is gone without touching data/ or .env*. `.DS_Store` and the four `.idea/` files are no longer tracked (AUD-ROOT-005). `.bot-state.json.bak` and `cookies.txt` were moved into the operator's backups folder, and each copy's sha256 matches its source. backup-state.ts copies the root `.bak` only when it is a regular file, so backup-state and db-upgrade still work now that it is gone. The after-the-sweep hash check printed SWEEP-UNTOUCHED.**

## Performance

- **Duration:** about 35 min wall clock, including two operator checkpoints
- **Started:** 2026-12-09T05:44:14Z
- **Completed:** 2026-12-09T06:19:00Z
- **Tasks:** 3 (two operator checkpoints and the tracer sweep)
- **Files modified:** 10 (backup-state.ts, tempRepo.ts, dbUpgrade.test.ts, README.md, 25-HYG01-SWEEP.json, and five files removed from the index only)

## Accomplishments
- `scripts/backup-state.ts`: `.bot-state.json.bak` moved from FIXED_REQUIRED to ALLOWED_ABSENT. It is copied and hashed when it is a regular file and listed ABSENT when it is missing. A directory, link or anything else at that path still refuses the backup. Self-check is 15/15 (new cases: absent, directory, link). The 2026-12-08-2 folder and its archive both still verify.
- `test/integration/dbUpgrade.test.ts`: the failed-backup case still forces a real backup failure. It now removes the chain-1 Ignition journal (a FIXED_REQUIRED file) through `CHAIN1_JOURNAL_REL` exported from `tempRepo.ts`. All of its assertions are kept.
- AC-20: `git ls-files` lists no `.DS_Store` and no `.idea/` file, and both are still ignored (`.gitignore` lines 66 and 15). The working copies stay on disk.
- AC-21: both stale root files are in `C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-hyg01/` with matching sha256 (`stale-root-files.sha256`), and both are gone from the repo root. The contents of `cookies.txt` were never printed.
- AC-22: there are no agent worktrees (`.claude/worktrees/` is empty, and `git worktree list` shows only the main checkout). Nothing was removed.
- AC-23: SWEEP-UNTOUCHED (before/after sha256 over data/ and .env*), and IGNITION OK 10.

## Task Commits

1. **Task 1: operator saves the protected-file hashes before the sweep:** no commit. It wrote only `protected-before.sha256` in the backups folder.
2. **Task 2 (tracer): the sweep**
   - `90ce32ea` (chore): backup-state copies .bot-state.json.bak only when present (backup-state.ts, tempRepo.ts, dbUpgrade.test.ts together)
   - `a72aff60` (chore): untrack .DS_Store and the .idea/ files, `Fixes: AUD-ROOT-005`
   - `33f7c333` (docs): README no longer says the repo carries .bot-state.json.bak (deviation 1)
   - `1934771a` (docs): HYG-01 sweep record
3. **Task 3: operator confirms data/ and .env* are unchanged:** `435671d7` (docs): AC-23 protected files unchanged

**Plan metadata:** the SUMMARY commit and the STATE/ROADMAP commit follow this file.

## Files Created/Modified
- `scripts/backup-state.ts`: `.bot-state.json.bak` is optional, a non-file there still refuses, and the header and self-check fixtures are updated
- `test/integration/fixtures/tempRepo.ts`: exports `CHAIN1_JOURNAL_REL` and writes the journal through it (same bytes as before)
- `test/integration/dbUpgrade.test.ts`: the failed-backup case removes the journal instead of the `.bak`
- `README.md`: the line-409 sentence about the repo carrying `.bot-state.json.bak` is updated
- `.DS_Store`, `.idea/.gitignore`, `.idea/crypto-snipe-bot.iml`, `.idea/modules.xml`, `.idea/vcs.xml`: removed from the index only
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-HYG01-SWEEP.json`: the sweep record (backup folder, copied[], untracked[], worktrees, ignition, backup_state_checks, protected_check)

## Decisions Made
- `.bot-state.json.bak` is optional in backup-state, and only a regular file is accepted at that path (see key-decisions). This keeps AUD-SCRIPTS-016's "backup refuses first" directory case.
- The backup folder name `2026-12-08-hyg01` was kept for every step, including Task 3, so the before and after hash files are in the same folder.
- AC-23 is recorded honestly as an orchestrator run at the operator's request. The before-hashes were taken by the operator.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] README said the repo carries .bot-state.json.bak**
- **Found during:** Task 2 (relocating the stale root files)
- **Issue:** README.md line 409 said "The current repo carries `.bot-state.json.bak` from 2026-03-22". That is false once the sweep moves the file.
- **Fix:** The sentence now says the file was moved into the operator's backups folder in Phase 25 (HYG-01), and that backup-state copies a root `.bak` only when one exists.
- **Files modified:** README.md
- **Verification:** the README diff is one line, and the rest of the paragraph is unchanged.
- **Committed in:** `33f7c333`. This is an extra commit the plan did not list. The plan expected three commits plus the Task 3 record.

**2. [Rule 3 - Blocking] The untrack commit was made from the staged index, not with a pathspec**
- **Found during:** Task 2 (step 2, `git rm --cached`)
- **Issue:** The plan's rule is to commit with a pathspec (PROTOCOL.md section 6). After `git rm --cached` the five paths are index-only removals, and the pathspec form of `git commit` found nothing to match.
- **Fix:** The commit was made from the staged index, which held only the five removals.
- **Files modified:** .DS_Store and the four .idea/ files (index only)
- **Verification:** `git show --stat a72aff60` lists exactly the five paths (34 deletions, the binary .DS_Store included) and nothing else. The message ends `Fixes: AUD-ROOT-005`. All five files are still on disk and still ignored.
- **Committed in:** `a72aff60`

### Process deviations (no code)

**3. AC-23 after-hash run by the orchestrator, not the operator**
- Task 3 says the operator runs the one-liner. The operator asked the orchestrator to run it ("Can't you run that"). The orchestrator ran the plan's exact single line against the same folder. All hash output went to `protected-after.sha256`, no hash or file content was shown to any agent, and it printed `SWEEP-UNTOUCHED` at 2026-12-09T06:15:23Z. This executor did not re-run it and did not open either hash file. It only checked that both exist and are non-empty. `protected_check` records exactly this.

**4. A wrong claim in the resume note: the 2026-12-08-2 folder was not missing**
- A resume hand-off said the backup folder `C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-2` was missing. That was wrong. The folder exists, and the plan's original verify (`backup-state.ts --verify` of that folder) passed: VERIFY OK, 17/17 entries. The archive verify passed too. Both results are in `25-HYG01-SWEEP.json` under backup_state_checks. No change to the plan's checks was needed.

---

**Total deviations:** 2 auto-fixed (1 Rule 2, 1 Rule 3) and 2 process deviations recorded.
**Impact on plan:** the README fix keeps the docs true after the move. The index commit holds exactly the planned five paths. Neither adds scope, and no recording, money-path trace, Ignition record or contract bytecode changed (no D-STOP-THE-LINE event).

## Issues Encountered
None beyond the deviations above.

## Known Stubs
None.

## User Setup Required
None - no external service configuration required.

## Next Phase Readiness
- Ready for 25-04.
- 25-10 moves the Ignition record path in `tempRepo.ts` only, through `CHAIN1_JOURNAL_REL`.
- The D-08 database copy in 25-22, backup-state and db-upgrade no longer need a root `.bot-state.json.bak`.
- For the operator: the `cookies.txt` copy in `2026-12-08-hyg01` may hold session cookies. It lives only in the backups folder. `.DS_Store` and `.idea/` remain on disk, ignored by git.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED
- FOUND: scripts/backup-state.ts, test/integration/fixtures/tempRepo.ts, test/integration/dbUpgrade.test.ts, README.md, 25-HYG01-SWEEP.json
- FOUND: 90ce32ea, a72aff60, 33f7c333, 1934771a, 435671d7 (ancestors of HEAD); the only deletions are a72aff60's five intended index removals
- Task 2 non-test checks and Task 3 verify re-run at close-out: pass
