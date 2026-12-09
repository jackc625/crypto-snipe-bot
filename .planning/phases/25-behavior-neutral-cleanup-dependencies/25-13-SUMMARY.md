---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 13
subsystem: testing
tags: [wave-gate, w2, audit-register, commit-order, prettier, fixedbug, proof-hashes]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-09 contracts package rename (67607944), 25-10 root rewiring, 25-11 .env.example sync with Fixes: AUD-ROOT-004 (144c019d), 25-12 Prettier and the fmt: commit (20a90da8), 25-02 gate/wave-gate.sh"
provides:
  - "AUD-ROOT-004 recorded fixed (phase 25, fix_commit 144c019d)"
  - "AC-30 / AC-53 commit-order facts: the AUD-TESTI-017/-021/-024 fixes precede the 25-09 rename; the AUD-OD21-001 renormalize precedes the fmt: commit"
  - "30 Phase 24 fixedBug assertion values back to their exact proven text (under // prettier-ignore), so check.ts --stage phase24 --through-wave D passes after the fmt: commit"
  - "gate/W2-GATE-RESULT.json: W2 gate GATE_FAIL=0 at 57dc14cf (469 files, 2614/2614, untouched, ledger ok, census 17/floor 17, format:check ok), with order_checks and pre_gate_fix"
affects: [25-14, 25-21, 25-25, 25-26, 26, 27]

actuals:
  tokens: 11400
  tasks: 2
  commits: 3
plan_head_before: 4cb496c5c148393cd24f525eeb49a5c8098af60e
plan_head_after: a080948892af55234ab8480ad7e8d7bb8b132a70

tech-stack:
  added: []
  patterns:
    - "A fixedBug `correct` / `actual` value that a Phase 24 proof hashed keeps its proven text under `// prettier-ignore`; the proof hash is over the TypeScript printer output, which keeps an object literal's multi-line flag and trailing comma, so a reflow changes the hash even when the value is the same"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W2-GATE-RESULT.json
  modified:
    - .planning/audit/findings/AUD-ROOT-004.json
    - test/realpath/triage/AUD-ANTIRUG-008.test.ts
    - test/realpath/triage/AUD-BUY-001.test.ts
    - test/realpath/triage/AUD-BUY-002.test.ts
    - test/realpath/triage/AUD-BUY-020.test.ts
    - test/realpath/triage/AUD-BUY-030.test.ts
    - test/realpath/triage/AUD-DB-003.test.ts
    - test/realpath/triage/AUD-DB-025.test.ts
    - test/realpath/triage/AUD-EXIT-004.test.ts
    - test/realpath/triage/AUD-EXIT-007.test.ts
    - test/realpath/triage/AUD-EXIT-010.test.ts
    - test/realpath/triage/AUD-EXIT-014.test.ts
    - test/realpath/triage/AUD-SCRIPTS-004.test.ts
    - test/realpath/triage/AUD-TX-002.test.ts
    - test/realpath/triage/AUD-TX-012.test.ts
    - test/realpath/triage/AUD-TX-021.test.ts
    - test/realpath/triage/AUD-TX-031.test.ts

key-decisions:
  - "The fmt: commit's break of check.ts --stage phase24 (fail=30, 'assertion changed after its proof') is fixed by restoring each reflowed fixedBug value's exact pre-fmt text under // prettier-ignore (f82d4a54). The other options were not taken: set-triage --assertion-edit entries are reserved for an independent Phase 24 wave-gate reviewer ('wave-<A-D> gate'), and making the hash ignore layout would change audit tooling that every proof record depends on. The restore leaves the checker and the register unchanged, and every hash is byte-equal to its proof again"
  - "No separate realpath run for the restore. The 16 files compile to the same JavaScript as HEAD (ignoring whitespace and trailing commas), and the W2 gate's full suite, the next step, ran them: 2614/2614"
  - "The AUD-ROOT-004 note says only what 25-11 did: NODE_ENV added and the 7 keys read nowhere removed. ETH_FORK_RPC_URL was already listed, and RPC_TIMEOUT_MS has been read since Phase 24. A first draft of the note claimed ETH_FORK_RPC_URL was added; it was corrected before the commit"

patterns-established:
  - "Before a formatting pass over test/, run check.ts --stage phase24 --through-wave D. It is the step that sees a proven fixedBug value reflowed"

requirements-completed: [HH-01, CLEAN-01, CLEAN-04, DEPS-04]

coverage:
  - id: D1
    description: "AC-30 / AC-53 order rules: the AUD-TESTI-017, -021 and -024 fix commits are ancestors of the 25-09 rename commit; the AUD-OD21-001 renormalize commit is an ancestor of the fmt: commit"
    requirement: HH-01
    verification:
      - kind: other
        ref: "git merge-base --is-ancestor 1fb65810/113160f4 67607944 -> 0; git merge-base --is-ancestor 6cb4be82 20a90da8 -> 0 (Task 1 <automated>, exit 0)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AUD-ROOT-004 is a phase-25 fixed record with fix_commit 144c019d; check.ts --stage triage and --stage phase24 --through-wave D pass (AC-54 W2 part)"
    requirement: CLEAN-01
    verification:
      - kind: other
        ref: "Task 1 <automated> run as written after f82d4a54: RESULT PASS stage=triage fail=0; RESULT PASS stage=phase24 through=D fail=0; node assertion exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "30 Phase 24 fixedBug assertions back to their proven text after the fmt: commit; hashes equal their proof records; Prettier and behavior unchanged"
    requirement: CLEAN-04
    verification:
      - kind: other
        ref: "fixed-bug-scan over the 16 files: 30 of 30 (ID, claim) hashes equal the proof records, 0 scan problems; prettier --check exit 0; transpiled output equal to HEAD for 16 of 16 files"
        status: pass
      - kind: integration
        ref: "W2 gate full railed suite at 57dc14cf: 469 files, 2614/2614 (includes all 16 files)"
        status: pass
    human_judgment: false
  - id: D4
    description: "W2 gate GATE_FAIL=0 on Node 22.16.0 and its record committed with order_checks; recordings compared 158/158; census 17 sites (locked 15, unlocked 2), floor 17, unchanged from W1; format:check passes (AC-07 gate, AC-51, AC-52 W2)"
    requirement: DEPS-04
    verification:
      - kind: other
        ref: "bash gate/wave-gate.sh W2 $TEMP/gate-25-W2 -> GATE_FAIL=0 (every step exit 0; knip and check:cycles not yet present)"
        status: pass
      - kind: other
        ref: "Task 2 <automated>: GATE_FAIL=0 line found; W2-GATE-RESULT.json gate_fail 0, order_checks present, format:check step exit 0 -> exit 0"
        status: pass
    human_judgment: false

duration: 57min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 13: W2 Closures and the W2 Gate Summary

**The W2 gate passed on its first run (GATE_FAIL=0 at 57dc14cf: 469 files, 2614/2614, data/ untouched, recordings 158/158, census 17 sites with floor 17, format:check green). AUD-ROOT-004 is recorded fixed, and both AC-53 order rules hold. Before the gate, the register check found that the fmt: commit had reflowed 30 proven Phase 24 assertions (`check.ts --stage phase24` fail=30). Their exact proven text is now restored under `// prettier-ignore`, and no value, checker rule or register record changed.**

## Performance

- **Duration:** 57 min (the gate run took about 25 min)
- **Started:** 2026-12-09T18:12:00Z
- **Completed:** 2026-12-09T19:09Z
- **Tasks:** 2
- **Files modified:** 18

## Accomplishments

- **Order checks (AC-30 / AC-53):** `Fixes: AUD-TESTI-017` (1fb65810) and `Fixes: AUD-TESTI-021` / `-024` (113160f4) are ancestors of `refactor(25-09): move contracts tooling` (67607944). `Fixes: AUD-OD21-001` (renormalize, 6cb4be82) is an ancestor of the `fmt:` commit (20a90da8). Both results are recorded in `order_checks`.
- **AUD-ROOT-004** fixed (phase 25, fix_commit 144c019d). check.ts `--stage triage` and `--stage phase24 --through-wave D` both PASS (fail=0, pending=0).
- **fixedBug restore (f82d4a54):** 30 claims in 16 triage files are byte-equal to their proofs again (details under Deviations).
- **W2 gate passed** on its only run. Every step was ok: tsc x3; full railed suite 469 files, 2614/2614 (W1 was 468/2605; the new file is 25-11's envExampleReadSync), verdict untouched, ledger ok; recordings 158 of 158 matched; both mock gates; census `17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17`, the same as W1 (the file count for scripts dropped from 35 to 34 because 25-09 moved the deploy script into contracts/); floor history; commit taxonomy 0 violations; check.ts triage and phase24 through D; `npm run format:check`; clean tree. knip and check:cycles are recorded as not yet present.
- **gate/W2-GATE-RESULT.json:** the gate record plus `order_checks` and `pre_gate_fix`.

## Task Commits

1. **Task 1 (tracer): order checks and the AUD-ROOT-004 closure**
   - fixedBug text restore: `f82d4a54` (test)
   - AUD-ROOT-004 fixed: `57dc14cf` (docs)
2. **Task 2: the W2 gate and its record:** `a0809488` (docs)

Tracer gate (Task 1): interactive mode, end-of-phase, automated-only verify. The verify was re-run as written after the restore and passed on the exact content committed in 57dc14cf, before Task 2.

## Files Created/Modified

- `.planning/audit/findings/AUD-ROOT-004.json`: phase-25 fixed record (status confirmed to fixed, triage block)
- `test/realpath/triage/` (16 files): each reflowed fixedBug `correct` / `actual` value is back to its proven text under `// prettier-ignore` (1 to 10 properties per file, 33 properties in all)
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W2-GATE-RESULT.json`: the W2 gate record

## Decisions Made

See key-decisions in the frontmatter. The main point: the restore keeps the Phase 24 proof chain exact (same hash, same checker, same register). It does not record 30 "equivalent" edits under a reviewer label meant for Phase 24's independent wave-gate agents, and it does not change the hash function every proof record was built on.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The fmt: commit broke `check.ts --stage phase24 --through-wave D` (fail=30)**
- **Found during:** Task 1 verify. The plan's verify pipes nothing, but my first run piped check.ts through `tail`, which hid its exit code. I read the `RESULT FAIL stage=phase24 through=D fail=30` line, diagnosed it, and re-ran the verify exactly as written after the fix.
- **Issue:** every failure read "assertion changed after its proof; an independent gate reviewer must record it". A proof's hash is sha256 over `ts.createPrinter().printNode(...)` of the fixedBug `correct` / `actual` value. The printer keeps an object literal's multi-line flag and trailing commas, so Prettier's reflow in 20a90da8 changed 30 hashes in 16 files although no value changed. Measured: at 2bdb6975 (just before fmt:) all 30 hashes equal their proofs, and fmt: is the only commit since then that touched these files. 25-12 did not run this check stage after its formatting pass.
- **Fix:** each changed property (33 in all: 30 claims, 3 of which had both `correct` and `actual` reflowed) restored to its exact 2bdb6975 text, reindented to its new depth, under `// prettier-ignore`.
- **Files modified:** the 16 test/realpath/triage files listed above
- **Verification:** 30 of 30 hashes equal their proofs, with 0 scan problems; `prettier --check` exit 0; each file transpiles to the same JavaScript as HEAD (ignoring whitespace and trailing commas); the Task 1 verify passed as written; and the W2 gate's full suite ran all 16 files: 2614/2614.
- **Committed in:** f82d4a54. I first committed it as d5ccaa69 without the attribution trailer, then amended it before anything built on it and before any push.

**2. [Rule 1 - Record accuracy] AUD-ROOT-004 note corrected before commit**
- My first `set-triage` note said 25-11 added ETH_FORK_RPC_URL. The 25-11 SUMMARY and `git grep` show that ETH_FORK_RPC_URL was already listed, and that RPC_TIMEOUT_MS has been read since Phase 24 (src/exitEngine.ts:2163, src/anti-rug/dryRunOutcomes.ts:103). I re-ran set-triage with an accurate note. It merges over the existing block, so only the final note was committed.

**3. [Rule 1 - Record accuracy] Wrong full SHA in the gate record, caught before commit**
- I typed the full SHA of f82d4a54 into `pre_gate_fix.commit` by hand and got the tail wrong. A check that every SHA in the record resolves caught it. It was corrected to f82d4a54feda64376a7fcf5ac9ac1333c94e9fa1, and all 8 SHAs in the record resolve.

---

**Total deviations:** 3 (1 blocking register-check fix, 2 record corrections caught before commit)
**Impact on plan:** test-file layout only. src/, the recordings, the audit tools and the register rules are unchanged, and no assertion was loosened. W2 is gated.

## Issues Encountered

- **Warn-level error lines in the suite log** (`getBlockNumber is not a function` from gasMultiplier.test.ts, `THIRD_PARTY_HTTP_REFUSED`, `flashbots.wait.head-error`): these come from tests that drive error paths on purpose. The W1 run-3 log has the same counts (4, 2, 7). There is no stderr block and no Errors or Unhandled section.
- **D-STOP-THE-LINE check:** recordings 158 of 158 matched, the commit taxonomy found 0 violations, and the census is unchanged. This plan touched no file under contracts/, test/realpath/recordings/ or the Ignition record.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- W2 is gated, so W3 (25-14 onward) may start.
- **Keep the 33 `// prettier-ignore` lines in test/realpath/triage.** Removing one, or reflowing a proven fixedBug value, makes `check.ts --stage phase24` fail again. Any plan that formats or moves these files (Phase 27 file moves included) must keep each value's text.
- **For Phase 26 (TypeScript 7):** the proof hashes are TypeScript printer output. A TypeScript version whose printer emits these literals differently would fail every changed claim. Run `check.ts --stage phase24 --through-wave D` right after that upgrade and treat a failure as a tooling question for the operator; it does not mean an assertion changed.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: gate/W2-GATE-RESULT.json, .planning/audit/findings/AUD-ROOT-004.json (status fixed, triage.phase "25")
- FOUND (ancestors of HEAD): f82d4a54, 57dc14cf, a0809488; no deletions in 4cb496c5..HEAD
- Task 1 verify exit 0 (as written); Task 2 verify exit 0 (log ends GATE_FAIL=0; record gate_fail 0, order_checks, format:check exit 0)
