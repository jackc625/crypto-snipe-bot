---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 08
subsystem: testing
tags: [wave-gate, w1, audit-register, process-tree, sqlite-wal, windows, aud-db-047]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 Phase 25 closure record (set-triage --phase 25), 25-02 gate/wave-gate.sh, 25-03..25-07 the W1 fixes and the D-07 deletion"
provides:
  - "W1 closures in the register: AUD-ROOT-005, AUD-SCRIPTS-010, AUD-TESTI-017, -021, -024, AUD-SCRIPTS-001 fixed (phase 25, fix commits); AUD-TESTI-019/-022/-023 owner_phase 28"
  - "gate/W1-GATE-RESULT.json: W1 gate GATE_FAIL=0 at 01aac6ac (468 files, 2605/2605, untouched, ledger ok), census_note (10 removed D-07 sites, SIG-006 excluded), runs (runs 1 and 2 failed and why; run 3 operator-approved)"
  - "test/rails/spawnRailedChild.ts watchProcessTree(pid, setupMs): wait until a force-killed process tree has fully exited (win32: held process handles via PowerShell; POSIX: process table)"
  - "Launcher worlds (deliberateLauncher.ts withLauncher) wait for the killed tree to fully exit before the database probe and reopen"
  - "AUD-DB-047 (S3, candidate, owner Phase 29): a start right after a force-kill may fail its first database read (inferred, not reproduced, fails safe); STATE interim rule"
affects: [25-09, 25-13, 28, 29]

actuals:
  tokens: 14200
  tasks: 2
  commits: 6
plan_head_before: c154da142d33e25bab6d9dfcc6b2692f1cae4326
plan_head_after: b11dba4c8dc00ffd17f7f6cbac60e9bf2b6da61a

tech-stack:
  added: []
  patterns:
    - "Wait for a force-killed grandchild by holding its process handle from before the kill (PowerShell System.Diagnostics.Process.Handle, then WaitForExit), not by process-table absence: a held handle pins the object (no PID reuse) and the object is signaled only after teardown, mapped views included"
    - "A test helper that cannot set up its watch, or whose wait times out, reports exited false with a named reason; the caller turns it into a world fault (never a silent pass)"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W1-GATE-RESULT.json
    - .planning/audit/findings/AUD-DB-047.json
  modified:
    - .planning/audit/findings/AUD-ROOT-005.json
    - .planning/audit/findings/AUD-SCRIPTS-010.json
    - .planning/audit/findings/AUD-TESTI-017.json
    - .planning/audit/findings/AUD-TESTI-019.json
    - .planning/audit/findings/AUD-TESTI-021.json
    - .planning/audit/findings/AUD-TESTI-022.json
    - .planning/audit/findings/AUD-TESTI-023.json
    - .planning/audit/findings/AUD-TESTI-024.json
    - test/integration/backupState.test.ts
    - test/rails/spawnRailedChild.ts
    - test/realpath/triage/fixtures/deliberateLauncher.ts
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md
    - .planning/STATE.md

key-decisions:
  - "Operator Option B ('fix + track it') at the 25-08 decision checkpoint: harness fix d6c01145, finding AUD-DB-047, and a third W1 gate run beyond the plan's 'run once more'"
  - "The harness waits on held process handles (the process object is signaled only once Windows has torn the process down), not on process-table absence. Whether an exiting process is still listed is not something this repo can verify, and absence by PID is open to PID reuse. killProcessTree is unchanged"
  - "The finding is AUD-DB-047, not the next free file number 044: 24-31-PLAN.md pre-assigned AUD-DB-044..046 to WR-88, WR-89 and IN-77, which were deferred to Phase 29 and are not yet registered, so reusing those IDs would collide"
  - "AUD-DB-047 graded S3, capital none, status candidate (inferred, not reproduced, fails safe). It belongs to the DB slice, because the failing read is in src/utils/dbPath.ts / src/utils/db.ts"
  - "The failing statement at src/utils/db.ts:40:38 is the first read (user_version), not the WAL pragma (line 43). Earlier notes are corrected; in production the first read is src/utils/dbPath.ts:381"

patterns-established:
  - "watchProcessTree before killProcessTree whenever a test reopens a file the killed tree (a grandchild) had mapped"

requirements-completed: [CLEAN-01, HYG-01, HH-01]

coverage:
  - id: D1
    description: "W1 closures recorded: six findings fixed (phase 25) with fix commits; AUD-TESTI-021 names its Phase 28 remainder; AUD-TESTI-019/-022/-023 owner_phase 28 (AC-31, AC-54 W1 part)"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 1 <automated> node assertion at b11dba4c -> exit 0"
        status: pass
      - kind: other
        ref: "check.ts --stage triage RESULT PASS fail=0 pending=0 warn=0 (inside gate run 3 at 01aac6ac)"
        status: pass
    human_judgment: false
  - id: D2
    description: "W1 gate GATE_FAIL=0 on Node 22.16.0 and its record committed: gate_fail 0, census 17 sites (locked 15, unlocked 2), floor 17, census_note.removed 10 entries, runs 1-3 (AC-50, AC-51, AC-52 W1)"
    requirement: HYG-01
    verification:
      - kind: other
        ref: "bash gate/wave-gate.sh W1 C:/Users/jackc/AppData/Local/Temp/gate-25-W1-run3 -> GATE_FAIL=0 (468 files, 2605/2605, verdict untouched, ledger ok, recordings compared ok, census ok, commit taxonomy ok, triage and phase24 D PASS, clean)"
        status: pass
      - kind: other
        ref: "Task 2 <automated> node assertion on gate/W1-GATE-RESULT.json -> exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "Launcher worlds wait for the force-killed tree to fully exit before the probe and reopen (fix for SQLITE_IOERR_TRUNCATE at src/utils/db.ts:40 after taskkill)"
    requirement: HH-01
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-SCRIPTS-004.test.ts alone under verify-prod-untouched: 9/9, untouched, ledger ok"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-BUY-001.test.ts alone under verify-prod-untouched: 6/6, untouched, ledger ok"
        status: pass
      - kind: integration
        ref: "gate run 3 full suite: AUD-SCRIPTS-004 9/9 and AUD-BUY-001 6/6 under load; no stderr block, no Errors section"
        status: pass
    human_judgment: false
  - id: D4
    description: "AUD-DB-047 registered (S3, owner Phase 29, inferred, not reproduced, fails safe) with STATE.md interim rule; deferred-items entry resolved"
    verification:
      - kind: other
        ref: "check.ts --stage partial --slice DB PASS; --stage triage PASS; --stage phase24 --through-wave D PASS (fail=0 pending=0), after 01aac6ac"
        status: pass
    human_judgment: false

duration: 6h41m wall (includes the operator decision checkpoint; this continuation about 45 min)
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 08: W1 Closures and the W1 Gate Summary

**The W1 gate passes on its third run (GATE_FAIL=0 at 01aac6ac: 468 files, 2605/2605, data/ untouched, census 17 sites with floor 17). The register records every W1 closure and the Phase 28 re-owning. The two gate-blocking test failures are fixed: backupState's 15/15 pin, and a SQLITE_IOERR_TRUNCATE where the launcher harness now waits for a force-killed process tree to fully exit before it reopens the database. The possible real-world version is registered as AUD-DB-047.**

## Performance

- **Duration:** 6h41m wall clock, including the operator decision checkpoint. This continuation took about 45 min, of which the gate run was about 22 min.
- **Started:** 2026-12-09T08:19:46Z (first commit ba7038ef at 08:24Z)
- **Completed:** 2026-12-09T15:01Z
- **Tasks:** 2 (Task 1, and Task 2 with its two fixes and three gate runs)
- **Files modified:** 15

## Accomplishments

- **Register:** AUD-ROOT-005, AUD-SCRIPTS-010, AUD-TESTI-017, AUD-TESTI-021, AUD-TESTI-024 and AUD-SCRIPTS-001 are recorded fixed (phase 25, each with its fix commit). AUD-TESTI-021's note names its Phase 28 remainder. AUD-TESTI-019, -022 and -023 have owner_phase 28 (ba7038ef).
- **W1 gate passed (run 3).** Every step was ok: tsc x3; the full railed suite (468 files, 2605/2605, verdict untouched, ledger ok); recordings compared; both mock gates; census `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17`; floor history; commit taxonomy; check.ts triage and phase24 through D; clean tree. The log has no stderr block, no Errors section and no EBUSY or SQLITE errors.
- **gate/W1-GATE-RESULT.json:** the run-3 record, plus `census_note` (baseline 27/floor 24, now 17/floor 17, the 10 removed D-07 sites SIG-001..005 and SIG-007..011 with file, function and call, and SIG-006 as the excluded view call) and `runs` (runs 1 and 2 failed and why; run 3 is the operator-approved extra run).
- **Harness fix (d6c01145):** a new `watchProcessTree` in the sanctioned spawner. `withLauncher` watches the launcher's tree before the force-kill and waits, 60 s at most, until every process has fully exited. Only then does it run the database probe and the reopen. A timeout is a named world fault.
- **AUD-DB-047** registered with the interim rule in STATE.md (01aac6ac).

## Task Commits

1. **Task 1 (tracer): W1 closures and Phase 28 re-owning:** `ba7038ef` (docs)
2. **Task 2: the W1 gate and its record**
   - gate run 1 failed: backupState pin fix `4b538cab` (fix)
   - gate run 2 failed: blocker written down `030869da` (docs), then the operator decision checkpoint
   - harness fix `d6c01145` (fix)
   - AUD-DB-047, STATE line, deferred-items resolved `01aac6ac` (docs)
   - gate run 3 passed: record `b11dba4c` (docs)

Tracer gate (Task 1): interactive, end-of-phase, automated-only verify, re-run and passed before Task 2.

## Files Created/Modified

- `.planning/audit/findings/AUD-ROOT-005, AUD-SCRIPTS-010, AUD-TESTI-017, -021, -024 .json`: phase-25 fixed records (AUD-SCRIPTS-001 was already fixed in 25-07, and the call is idempotent)
- `.planning/audit/findings/AUD-TESTI-019, -022, -023 .json`: owner_phase "28"
- `test/integration/backupState.test.ts`: requires all 15 self-check cases a..o
- `test/rails/spawnRailedChild.ts`: `watchProcessTree`, `ProcessTreeWatch`, `ProcessTreeExit` (additive; killProcessTree unchanged)
- `test/realpath/triage/fixtures/deliberateLauncher.ts`: watch before the force-kill, wait for full exit, then probe and reopen
- `.planning/audit/findings/AUD-DB-047.json`: the new finding
- `.planning/STATE.md`: Blockers / Concerns line for AUD-DB-047 with the interim rule
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md`: the gate-blocker entry is resolved
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W1-GATE-RESULT.json`: the W1 gate record

## Decisions Made

See key-decisions in the frontmatter. The main points:

- **How the wait works.** On Windows a PowerShell process reads the tree from Win32_Process (following a child only when it was created after its parent) and opens and holds a handle to each member. It drops a member whose start time does not match, because its PID was reused. After the kill it waits on each handle with `WaitForExit`. A held handle pins the very process, so PID reuse cannot fool the wait, and a process object is signaled only after teardown. On Linux and macOS a member counts as exited when it is gone (ESRCH) or is a zombie.
- **Which processes need it.** A launcher that ends on its own needs no wait: it exits only on its bot child's `exit` event, which libuv raises once that process is signaled. A force-killed direct child is not exposed either, which is why exitAttemptKillPoints and AUD-EXIT-017 never failed. Only a force-killed grandchild is exposed, and that is the launcher world.
- **Finding ID and grade.** It is AUD-DB-047, because 044..046 are pre-assigned in 24-31-PLAN.md. It is graded S3, capital none, candidate, owner Phase 29. It is an S3 outside both populations, so it needs no card, triage record, additions row or escalation (AUD-DB-041 precedent, 9a083b83).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] backupState wrapper test pinned 12/12 self-check cases**
- **Found during:** Task 2, gate run 1
- **Issue:** plan 25-03 (90ce32ea) added self-check cases m, n and o, so `backup-state --self-check` prints 15/15. The wrapper test still pinned 12/12 and listed only cases a..l.
- **Fix:** CASES lists a..o. Every case must print PASS and the total must read 15/15. No assertion was loosened.
- **Files modified:** test/integration/backupState.test.ts
- **Committed in:** 4b538cab

**2. [Rule 3 - Blocking, operator Option B] Harness: wait for the force-killed tree to fully exit before the reopen**
- **Found during:** Task 2, gate runs 1 and 2
- **Issue:** `test/realpath/triage/AUD-SCRIPTS-004.test.ts` failed under the full suite: in run 1 case guard-changed-during-confirmation, in run 2 that case and no-typed-confirmation. Each failed with `SqliteError: disk I/O error`, `SQLITE_IOERR_TRUNCATE`, at src/utils/db.ts:40:38 in restartGraph. This happened after the launcher's force-kill (taskkill /F /T) and after the exclusive-mode probe had opened the database. The file passes alone. Inferred cause, not proven: the killed bot (a grandchild) closes its handles before Windows unmaps its view of `graph.db-shm`, so the probe passes but SQLite cannot truncate the -shm.
- **Fix:** `watchProcessTree` (above), then in `withLauncher`: watch, kill, wait for full exit (60 s), and only then probe and reopen. A timeout or a failed watch is a named world fault. No assertion was loosened, no retry was added around the reopen, and `src/` is unchanged.
- **Files modified:** test/rails/spawnRailedChild.ts, test/realpath/triage/fixtures/deliberateLauncher.ts
- **Verification:** first a scratch mechanics check: a node parent and grandchild were both watched, the full exit came 64 ms after the kill, and a never-killed tree reported exited false naming its PID. Then each file was run once alone under verify-prod-untouched: AUD-SCRIPTS-004 9/9 and AUD-BUY-001 6/6, untouched, ledger ok. Both also passed under the gate run 3 load.
- **Committed in:** d6c01145. I first committed it as 6c9169d4, then amended it before anything built on it and before any push, to correct "the WAL pragma" to "the first read (user_version)" in its message and comments.

**3. [Operator Option B] AUD-DB-047 registered (possible real-world version)**
- **Issue:** the operator stops the bot by force-killing its PID. A start right after that could pass the D-636 boot probe (`openDatabaseExclusively`, which keeps the WAL index in its own memory and never maps `-shm`) and then fail its first database read (`src/utils/dbPath.ts:381`). That fails safe: the start refuses before any write.
- **Fix:** the finding (S3, candidate, owner Phase 29, found_phase 25, related AUD-SCRIPTS-020 and AUD-SCRIPTS-004). The recommendation is to reproduce it first, then make the boot's "database free?" judgment cover the WAL index, or refuse with a clear "still being released, wait and retry" message. A STATE.md line names it with the interim rule "after force-killing the bot, wait a few seconds before starting it again", and the deferred-items entry is resolved. `check.ts --stage triage` and `--stage phase24 --through-wave D` both PASS (fail=0, pending=0) after the commit.
- **Committed in:** 01aac6ac

**4. [Operator Option B] A third W1 gate run**
- Beyond the plan's "run the gate once more". It is recorded as `runs[2]` in W1-GATE-RESULT.json.

**5. [Rule 1 - Record accuracy] The failing statement was misnamed**
- The 030869da notes and the checkpoint said "the WAL pragma at db.ts:40". Line 40 is the `user_version` read, the first read under Vitest; the WAL pragma is line 43. Corrected in deferred-items.md, the finding, the code comments and the fix commit message.

---

**Total deviations:** 5 (1 test bug, 1 blocking harness fix, 1 finding registration, 1 extra gate run, 1 record correction); items 2 to 4 were ruled by the operator.
**Impact on plan:** test-harness changes only. `src/` and recordings are unchanged, and no assertion was loosened. W1 is gated.

## Issues Encountered

- `state.add-blocker` wrote a new `### Blockers` section at the end of STATE.md instead of using `## Blockers / Concerns`. I restored the file and added the line by hand in the existing section.
- An ad-hoc `tsc` of the two changed test helpers reported two errors, both in other harness files (`import.meta` under my `--module commonjs` flag). The gate's tsconfig does not cover test/. The changed files themselves type-check clean.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: test-process-spawn | test/rails/spawnRailedChild.ts | `watchProcessTree` starts `powershell.exe` (System32 path, `-NoProfile -NonInteractive -EncodedCommand`) from the sanctioned spawner on win32. It is a non-Node child with no rails preload, but it only reads Win32_Process through local CIM and holds handles to the test's own child processes. It makes no network connection (verify-prod-untouched's net watch covers it: run 3 verdict untouched), has a 10-minute cap, and is killed by its caller after the wait. |

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- W1 is gated, so W2 (25-09 onward) may start.
- Operator note: AUD-DB-047's interim rule is "after force-killing the bot, wait a few seconds before starting it again". The bot stays OFF for v7.0. Phase 29 owns reproducing it and fixing it.
- Phase 28 owns AUD-TESTI-019, -022 and -023, and the AUD-TESTI-021 remainder (the unpinned honeypot fixtures).

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: gate/W1-GATE-RESULT.json, .planning/audit/findings/AUD-DB-047.json, test/rails/spawnRailedChild.ts (watchProcessTree), deliberateLauncher.ts
- FOUND (ancestors of HEAD): ba7038ef, 4b538cab, 030869da, d6c01145, 01aac6ac, b11dba4c; no deletions in c154da14..HEAD
- Task 1 assertion exit 0; Task 2 verify exit 0 (run 3 log ends GATE_FAIL=0; record gate_fail 0, census 17/floor 17, 10 removed)
