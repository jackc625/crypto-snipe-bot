---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 22
subsystem: database
tags: [better-sqlite3, n-api, dependencies, sqlite, wal, prod-db-copy, deps-06]

requires:
  - phase: 25-21
    provides: W3 gate passed (GATE_FAIL=0 at 3e76550c), so wave W4 may start
  - phase: 24-31
    provides: schema 18 (chain_stop) and the read-only R9 tool scripts/check-real-db-migration.ts; live DB upgraded 7 to 18 on 2026-12-08
provides:
  - better-sqlite3 13.2.0 (N-API, one binary for any Node >= 22) in its own deps(25-22) commit, before the Node 26 switch
  - 25-DEPS06-EVIDENCE.json: 12.8.0 vs 13.2.0 comparison on copies of the operator's fresh backup, plus the live-file check
  - AC-48 and AC-49 hold
affects: [25-23, 25-24, 25-25, 25-26]

actuals:
  tokens: 5925
  tasks: 3
  commits: 3
plan_head_before: 03ea2166bb297cca4b5b6888496190a92391fd8f
plan_head_after: ff6691a7538b6a9f0b10dbc8178d77a2ddebd944

tech-stack:
  added: []
  patterns:
    - "Driver majors are proven on scratch copies of a fresh operator backup: probe JSON and the R9 report under the old and the new version, compared byte for byte, live files fingerprinted before and after"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-DEPS06-EVIDENCE.json
  modified:
    - package.json
    - package-lock.json

key-decisions:
  - "25-22: better-sqlite3 12.8.0 -> 13.2.0 landed in its own deps commit (5fd187c8) after the 12 vs 13 comparison on copies of backup 2026-12-09: probes byte-identical (user_version 18, journal_mode wal, pause_state row 1 paused 0, chain_stop empty), both R9 reports pass and identical (sha256 d5ebc487...); live data/ files unchanged (AC-49)"
  - "25-22: the npm allowScripts warning for bufferutil, es5-ext and utf-8-validate seen at the bump is left for DEPS-03 (plan 25-25); better-sqlite3 13.2.0 has no install script, so no allowScripts entry was added"

patterns-established:
  - "Operator-side fingerprint lines write hashes to a file under the backups folder; agents check only that the file exists and is non-empty, never print it"

requirements-completed: [DEPS-06, DEPS-02]

coverage:
  - id: D1
    description: "better-sqlite3 13.2.0 installed in its own deps(25-22) commit (one major, before Node 26; AC-44 part)"
    requirement: DEPS-02
    verification:
      - kind: other
        ref: "Task 2 <automated>: require('better-sqlite3/package.json').version matches ^13. (13.2.0); git show --stat 5fd187c8 touches only package.json and package-lock.json"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-48: on copies of the operator's fresh backup, 12.8.0 and 13.2.0 read identical user_version 18, journal_mode wal, pause_state and chain_stop rows; both R9 migration reports pass"
    requirement: DEPS-06
    verification:
      - kind: other
        ref: "Task 2 <automated>: probe-12 vs probe-13 JSON identical, journal_mode wal, user_version 18, r9-12 and r9-13 result pass, evidence equal true -> exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-49: live data/bot.db, -wal, -shm sha256 and modified time unchanged after the check (fingerprint compare printed LIVE-DB-UNCHANGED)"
    requirement: DEPS-06
    verification:
      - kind: manual_procedural
        ref: "Task 3 one-liner run by the orchestrator at the operator's request (bot confirmed off), 2026-12-10T01:12:07Z, printed LIVE-DB-UNCHANGED; Task 3 <automated>: live_check starts with LIVE-DB-UNCHANGED -> exit 0"
        status: pass
    human_judgment: false

duration: 90min
completed: 2026-12-10
status: complete
---

# Phase 25 Plan 22: better-sqlite3 13 on a prod-DB copy (DEPS-06) Summary

**better-sqlite3 is now 13.2.0 (N-API, one binary for any Node 22 or later), landed in its own `deps:` commit ahead of the Node 26 switch. On scratch copies of the operator's fresh backup (2026-12-09), 12.8.0 and 13.2.0 gave byte-identical reads: schema 18, WAL, kill switch off (pause_state row 1, paused 0), no chain stops. The R9 migration check passed under both versions with identical reports. The live database files were fingerprinted before and after and did not change.**

## Performance

- **Duration:** about 90 min, across two operator checkpoints (plan base 03ea2166 at 2026-12-09T23:43Z, last task commit 2026-12-10T01:13Z)
- **Started:** 2026-12-09T23:44:00Z
- **Completed:** 2026-12-10T01:13:24Z
- **Tasks:** 3 of 3
- **Files modified:** 3

## Accomplishments

- **Task 1 (operator, bot off):** fresh backup `C:/Users/jackc/crypto-snipe-bot-backups/2026-12-09`. It verifies OK with 17 entries: 15 present, and 2 absent (`.bot-state.json.bak`, which R7 removed, and `data/bot.db-wal`, which is also absent on the live side). The live files' fingerprints went to `deps06-live-before.txt` (2 lines).
- **Task 2 (tracer):** under 12.8.0, a read-only probe of a scratch copy under TEMP and `check-real-db-migration.ts --expect-version 18` on a work copy under the backup root. Then the bump to 13.2.0 (5fd187c8), and the same two runs on fresh copies. The probes are byte-identical. Both R9 reports pass, with identical content (report sha256 `d5ebc487...983cc6`: 12 tables, row counts equal, kill switch unchanged, second migration unchanged, work folder removed). The evidence is in `25-DEPS06-EVIDENCE.json` (18314dab). The lockfile drops the prebuild-install chain (29 packages) and adds node-addon-api.
- **Task 3:** the before/after fingerprint compare printed `LIVE-DB-UNCHANGED` at 2026-12-10T01:12:07Z. `live_check` is recorded (ff6691a7). Both fingerprint files are present and non-empty (2 lines each). No agent printed their contents.

## Task Commits

1. **Task 1: operator fingerprints and fresh backup:** no commit (operator writes only in the backups folder)
2. **Task 2: better-sqlite3 13.2.0:** `5fd187c8` (deps; its body carries the real 12 vs 13 comparison)
3. **Task 2: DEPS-06 evidence:** `18314dab` (docs)
4. **Task 3: AC-49 live DB unchanged:** `ff6691a7` (docs)

**Plan metadata:** recorded in the final docs commit.

## Files Created/Modified

- `package.json`: better-sqlite3 `^13.2.0`
- `package-lock.json`: 13.2.0 with node-addon-api; the prebuild-install chain is removed
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-DEPS06-EVIDENCE.json`: backup folder and verify line, versions, probe_12 and probe_13, r9_12 and r9_13, equal true, live_check

## Decisions Made

- The bump was committed only after both 13.2.0 reads matched. That way the `deps:` commit body records the real comparison and not a placeholder.
- No allowScripts entry was added. better-sqlite3 13.2.0 has no install script (`gypfile: false`).

## Deviations from Plan

### Procedure changes (no code impact)

**1. [Rule 2 - Data handling] Line A was split from the backup line, so the hashes go to a file**
- **Found during:** Task 1
- **Issue:** the plan's single line combined the fingerprint step and the backup step. The operator-side fingerprint output had to go only to `deps06-live-before.txt` and never to the agent transcript.
- **Fix:** the fingerprint step (Line A) ran on its own, writing to the file, before the backup line. The backup line ran unchanged on Node 22.16.0 by absolute path.
- **Verification:** `deps06-live-before.txt` non-empty (2 lines); backup VERIFY OK.

**2. [Operator request] The orchestrator ran Line A and the Task 3 check**
- **Found during:** Tasks 1 and 3
- **Issue:** the plan has the operator paste both one-liners.
- **Fix:** the operator confirmed the bot was off and asked the orchestrator to run them. The orchestrator ran the exact lines, with output going only to the two files under the backups folder. `live_check` says so: "run by the orchestrator at the operator's request, bot confirmed off". No agent read data/ beyond those hash and stat lines, which are written to files.
- **Verification:** Task 3 printed `LIVE-DB-UNCHANGED` (`cmp` of the before and after files exited 0).

**3. [Ordering] The 13.2.0 reads were done before the deps commit**
- **Found during:** Task 2
- **Issue:** the plan order is bump, commit, then the 13.2.0 reads. That would have left the commit body unable to state the comparison it claims.
- **Fix:** install 13.2.0, run both 13.2.0 reads on fresh copies, compare, then commit `deps(25-22)` with the comparison in its body. The commit still contains only package.json and package-lock.json.
- **Committed in:** 5fd187c8

---

**Total deviations:** 3 procedure changes (no production code changed; the bump is the plan's only code change)
**Impact on plan:** none on AC-48 or AC-49. Every check ran as written, only the order and who ran the lines differ.

## Issues Encountered

- **npm allowScripts warning at the bump:** npm named bufferutil, es5-ext and utf-8-validate as packages with install scripts that are not allowed. None of them is better-sqlite3, and the bump changed none of them. They are left for DEPS-03 in plan 25-25, which owns the allowScripts and clean-install work. Not a gate failure.
- R9 `older_build_check` is `skipped-no-step` under both versions. This is the tool's expected value when no older-build step is configured, and it is the same in both reports.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- better-sqlite3 13 is in, so the Node 26 switch (25-24, AC-53) no longer depends on a Node-ABI-specific binary.
- The live database is still schema 18, unchanged by this plan. The backup `2026-12-09` is a verified restore point taken under 12.8.0.
- Until 25-24, runs still use Node 22.16.0 by absolute path.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-10*

## Self-Check: PASSED

- FOUND: 25-DEPS06-EVIDENCE.json (live_check starts with LIVE-DB-UNCHANGED), deps06-live-before.txt and deps06-live-after.txt (non-empty)
- FOUND commits: 5fd187c8, 18314dab, ff6691a7 (git rev-list 03ea2166..HEAD = 3)
