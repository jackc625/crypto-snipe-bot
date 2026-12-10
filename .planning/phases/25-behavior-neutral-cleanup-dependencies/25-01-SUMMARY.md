---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 01
subsystem: infra
tags: [gitattributes, line-endings, ignition, audit-register, revert-proof, check.ts, set-triage]

requires:
  - phase: 24-capital-safety-fixes
    provides: "revert-proof.ts proof judge, check.ts --stage phase24/triage, d120.ts commit reading, set-triage.ts writer"
provides:
  - ".gitattributes: '* text=auto eol=lf', '.planning/intel/** text eol=lf', 'ignition/deployments/** -text'; working tree all LF"
  - "scripts/revert-proof.ts mergeAwareChain: the AC-14 chain follows merged branches (PR #4 merge), MERGE_BASE_JUNCTION for non-based branches"
  - "Phase 25 closure record: d120.ts judgePhase25Fix, check.ts phase \"25\" fixed records, set-triage.ts --phase 25"
  - "PROTOCOL.md section 11 'Phase 25 closure record'"
  - "AUD-OD21-001 recorded fixed (phase 25, fix_commit 6cb4be8)"
affects: [25-02, 25-08, 25-13, 25-21, 25-26, every Phase 25 plan that closes a finding]

actuals:
  tokens: 9500
  tasks: 3
  commits: 5
plan_head_before: 939d5ddb283ea8b86ae5761783827374310f2cba
plan_head_after: b026b7d3c03e62afb4f0a0bb265dd91d7bff224c

tech-stack:
  added: []
  patterns:
    - "Phase 25 closure: set-triage --phase 25 --outcome fixed --fix-commit <sha>; the commit that completes a fix ends with 'Fixes: <ID>'"
    - "Proof chain: first-parent spine, each merge preceded by its merged branch's own first-parent commits in the range"

key-files:
  created: []
  modified:
    - .gitattributes
    - scripts/revert-proof.ts
    - .planning/audit/tools/check.ts
    - .planning/audit/tools/d120.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/PROTOCOL.md
    - .planning/audit/findings/AUD-OD21-001.json

key-decisions:
  - "Working-tree rewrite: git checkout-index --force --all skipped the 430 CRLF/mixed files (stat-fresh index entries), so those 430 tracked paths were deleted and checked out again from the index (research A1 fallback); blobs unchanged, Ignition files untouched"
  - "AC-14 chain: a non-based merged branch gets a MERGE_BASE_JUNCTION entry (reported 'separated by the merge base of <M>'); an octopus merge is not expanded, so its commits stay off the chain and fail AC-14 by name"
  - "Phase 25 closure judge reuses d120GitFacts (frozen_at_sha..HEAD non-merge commits) and revert-proof fixesOf; a fix_commit outside that range, or without the exact 'Fixes: <ID>' line, is refused by both check.ts and set-triage.ts"
  - "set-triage --phase 25 refuses every record flag except --fix-commit/--note/--test-id, refuses --status, and never merges over another phase's fixed block"

patterns-established:
  - "Phase 25 closure record: {outcome fixed, phase \"25\", note, fix_commit[, test_id]}, status fixed (PROTOCOL.md section 11)"

requirements-completed: [CLEAN-01]

coverage:
  - id: D1
    description: "LF pinned with the Ignition record stored byte-for-byte; working tree all LF; Ignition files equal the 2026-12-08-2 manifest (AC-01..AC-04)"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 1 <automated> verifies 1-3 (rule lines, 0 w/crlf and 0 w/mixed, renormalize-only-.gitattributes commit, clean status after re-renormalize, 'IGNITION OK 10')"
        status: pass
    human_judgment: false
  - id: D2
    description: "Merge-aware AC-14 proof chain; check.ts --stage phase24 --through-wave D passes on main's merged history"
    verification:
      - kind: unit
        ref: "scripts/revert-proof.ts --self-test#AC-14 merge: (6 cases, 54/54 PASS)"
        status: pass
      - kind: integration
        ref: "check.ts --stage phase24 --through-wave D -> RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0"
        status: pass
    human_judgment: false
  - id: D3
    description: "Phase 25 closure record in check.ts/set-triage.ts, proven on AUD-OD21-001"
    verification:
      - kind: unit
        ref: "check.ts --self-test#147, 148, 149 (152/152 PASS)"
        status: pass
      - kind: integration
        ref: "check.ts --stage triage -> RESULT PASS stage=triage fail=0 pending=0 warn=0"
        status: pass
    human_judgment: false

duration: 23min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 01: Line endings, merge-aware proof chain and the Phase 25 closure record Summary

**`.gitattributes` pins LF and stores `ignition/deployments/**` byte-for-byte (all 10 Ignition files equal the 2026-12-08-2 manifest), the AC-14 proof chain now follows PR #4's merged branch so `--stage phase24 --through-wave D` goes from fail=97 to PASS, and the register accepts phase "25" fixed records judged by their `Fixes:` commit (AUD-OD21-001 is the first)**

## Performance

- **Duration:** 23 min (wall clock 04:11:59Z to 04:35Z, including the ~15 min phase24 stage run)
- **Started:** 2026-12-09T04:11:59Z
- **Completed:** 2026-12-09T04:35:07Z
- **Tasks:** 3
- **Files modified:** 7

## Accomplishments
- AC-01..AC-04: `.gitattributes` holds `* text=auto eol=lf`, keeps `.planning/intel/** text eol=lf`, then `ignition/deployments/** -text`. The renormalize commit changes only `.gitattributes`. The working tree went from 427 CRLF + 3 mixed to 0. `git add --renormalize .` afterwards leaves status clean. `IGNITION OK 10` against the 2026-12-08-2 manifest.
- `buildProofFacts` uses the new `mergeAwareChain`, and `check.ts --stage phase24 --through-wave D` now prints `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0` (it was `fail=97` at the planning HEAD). AC-14's rule is unchanged: fix commits must still be consecutive on the branch they were made on.
- Phase 25 closure record: `check.ts --stage triage` accepts phase "25" fixed records whose `fix_commit` is in HEAD's history and has the line `Fixes: <ID>`. `set-triage.ts --phase 25` writes them. PROTOCOL.md section 11 documents it. AUD-OD21-001 is fixed (phase 25, fix_commit 6cb4be8), and triage passes with fail=0.

## Task Commits

1. **Task 1 (tracer): .gitattributes, renormalize, working copies rewritten, Ignition hashes proven** - `6cb4be8` (chore; ends `Fixes: AUD-OD21-001`)
2. **Task 2: the AC-14 proof chain follows merged branches**
   - RED: `c746349` (test): `test(25-01): AC-14 merge cases fail on the first-parent chain (RED)`, scripts/revert-proof.ts only
   - GREEN: `09200b7` (fix): `fix(25-01): the AC-14 proof chain follows merged branches (PR #4 merge)`
3. **Task 3: Phase 25 closure record, proven on AUD-OD21-001**
   - `7a1aaf3` (feat): `feat(25-01): Phase 25 closure record in the audit register`
   - `b026b7d` (docs): `docs(25-01): AUD-OD21-001 fixed`

## TDD record (Task 2)

- **RED:** six `AC-14 merge:` self-test cases ran on the old chain (`$TEMP/rp-red.out`). The five non-linear cases FAILed on the planned assertion ("`<sha>` not on the first-parent chain"): back-to-back fixes on a merged branch, a commit between them, a branch fix plus a main fix after the merge, a branch not based on the merge's first parent, and a merge nested inside the merged branch. The linear case PASSed, and all 48 existing cases PASSed (49/54). Semantic assessment: valid RED. Each failure is the target assertion failing because branch commits are missing from the chain. None comes from a fixture, load or syntax fault.
- **GREEN:** `revert-proof.ts --self-test` 54/54 PASS, and every `AC-14 merge:` case passes.
- **REFACTOR:** none.
- Task 3 has no RED commit. Under D-02 a failing test comes first only where a bug is fixed, and Task 3 extends the register; the plan specifies one `feat` commit.

## Files Created/Modified
- `.gitattributes`: LF for every text file, with the Ignition record set to `-text`.
- `scripts/revert-proof.ts`: adds `MERGE_BASE_JUNCTION` and `mergeAwareChain`, uses them in `buildProofFacts`, and makes `consecutiveProblem` report the junction. Also updates the header and the `ProofFacts.firstParent` doc, and adds six `AC-14 merge:` self-test cases.
- `.planning/audit/tools/d120.ts`: adds `judgePhase25Fix`.
- `.planning/audit/tools/check.ts`: triage phase "25" (fixed only, needs fix_commit), the phase-25 fixed branch, the `phase24FrozenAtQuiet` reader, self-test cases 147-149 and a header note.
- `.planning/audit/tools/set-triage.ts`: adds `--phase 25` and a shared `commitFacts` reader, and updates the usage text.
- `.planning/audit/PROTOCOL.md`: section 11, a section 10 note on the merge-aware order, and a section 6 pointer.
- `.planning/audit/findings/AUD-OD21-001.json`: status fixed with a phase-25 triage record (the file was laid out once in canonical toJson form).

## Decisions Made
See key-decisions in the frontmatter. The main judgment calls:
- **Nested merges:** the fix expands a merge inside a merged branch the same way the plan's action says. It got a sixth self-test case so that code path is not untested.
- **Junction marker:** a chain entry that is not a commit, which only `indexOf` and `consecutiveProblem` read. No consumer passes chain entries to git (checked: revert-proof.ts, check.ts, and AUD-SCRIPTS-011.test.ts, which builds its own facts).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `git checkout-index --force --all` did not rewrite the CRLF working copies**
- **Found during:** Task 1
- **Issue:** after the commit, `git ls-files --eol` still showed 427 w/crlf and 3 w/mixed. checkout-index skips entries whose index stat is fresh (research assumption A1 did not hold).
- **Fix:** used the research's stated fallback. I listed the 430 tracked w/crlf/w/mixed paths, confirmed that none is under ignition/ or data/ and that the real .env is not among them (the tracked `.env.example` is), then deleted those paths and ran `git checkout-index --force --` on them. That left the index stat stale (status showed ` M` with identical blob hashes). The plan's AC-04 step `git add --renormalize .` refreshed it, and status was then empty.
- **Files modified:** none in git (working copies only; every blob hash is unchanged)
- **Verification:** Task 1 verifies 1-3 all exit 0; 0 w/crlf, 0 w/mixed; `IGNITION OK 10`
- **Committed in:** n/a (working tree only)

**2. [Rule 2 - Missing critical] Sixth `AC-14 merge:` case (nested merge)**
- **Found during:** Task 2
- **Issue:** the plan's action requires expanding merges inside a merged branch, but none of the five listed cases exercises that path.
- **Fix:** added the case `AC-14 merge: a merge inside the merged branch is expanded the same way` to the RED commit. It failed on the old code and passes now. The verify thresholds (>=4 FAIL, >=5 PASS) are met.
- **Committed in:** c746349 (RED), 09200b7 (GREEN)

**3. [Rule 2 - Missing critical] set-triage `--phase 25` refuses foreign record flags and `--status`, and never inherits another phase's fixed block**
- **Found during:** Task 3
- **Issue:** without this, `--phase 25` over an existing phase-23/24 fixed block would have carried its `proof`/`rail_test` into a phase-25 record.
- **Fix:** refuse those flags and `--status` with `--phase 25`, and merge only over an existing phase-25 block. Self-test 149 covers it.
- **Committed in:** 7a1aaf3

**4. [Doc] PROTOCOL.md section 10 note on the merge-aware order**
- Section 10 described the chain as plain first-parent order. A note recording the Task 2 change was added in the Task 3 commit, because PROTOCOL.md is a Task 3 file.

**Total deviations:** 4 (1 blocking, 2 missing-critical, 1 documentation)
**Impact on plan:** none on scope. Every acceptance criterion holds as written.

## Issues Encountered
- A malformed shell command (a heredoc that swallowed the rest of the command) ran during Task 3. I confirmed it changed nothing and redid the edit with the Edit tool.
- The working-tree rewrite and stale stat are described under deviation 1.

## Known Stubs
None.

## User Setup Required
None. No external service configuration is required.

## Next Phase Readiness
- Wave 2 (25-02..25-07) can start. The tree is LF, so the `fmt:` commit (AC-53 order) can follow. Every later Phase 25 closure uses `set-triage.ts --phase 25 --outcome fixed --fix-commit <sha> --note "..."`.
- The phase24 stage ran once in this plan (D-02). The next run is the W1 gate in 25-08.

## Self-Check: PASSED
- FOUND: every modified file (7)
- FOUND: commits 6cb4be8, c746349, 09200b7, 7a1aaf3, b026b7d (all ancestors of HEAD)
- Re-checked at the end: 0 w/crlf or w/mixed working copies; `IGNITION OK 10`; `RESULT PASS stage=triage fail=0`; check.ts self-test 152/152; revert-proof self-test 54/54; `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0`

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
