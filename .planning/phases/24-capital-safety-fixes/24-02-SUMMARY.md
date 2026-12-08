---
phase: 24-capital-safety-fixes
plan: 02
subsystem: audit-tooling
tags: [audit, check.ts, revert-proof, fixedBug, flip-gate, wave-gate, env-parser, R9, baseline]

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-01: 51 decided cards, the card-to-ruling map, AUD-DB-025 / AUD-DB-026 registered, OD-71..OD-74"
provides:
  - "inputs/phase24-population.json: the 107 frozen entries (group, wave, severity at freeze), 3 additions, judged against lib.ts PHASE24_FROZEN_COUNT / PHASE24_FROZEN_IDS_SHA256"
  - "check.ts --stage phase24 [--through-wave 0|A|B|C|D] with closure rules 1-13, the fixedBug scan and one-claim-per-test rule, phase-24 triage records, and the assertion-edit rule"
  - "test/realpath/harness/fixedBug.ts and the shared AST scan .planning/audit/tools/fixed-bug-scan.ts"
  - "set-triage.ts --phase 24, --status verified (validated proof contents only), --duplicate-of, --assertion-edit, the Phase 24 fork checks"
  - "scripts/check-knownbug-flips.ts (AC-06 flip gate)"
  - "scripts/revert-proof.ts: the R2 proof at each fix's own commit (D-56), --pinned, --validate (validateProofRecord), --smoke, --classify-check"
  - "gate/wave-gate.sh and gate/write-gate-result.cjs (GATE-RESULT.json)"
  - "src/utils/envNumber.ts (no consumer) and the AC-62 .env.example gate"
  - "24-BASELINE.json (the verified 2026-11-14 baseline every --manifest gate uses)"
  - "scripts/check-real-db-migration.ts and r9/schema-v7.json"
affects: [24-03, 24-04, 24-05, 24-06, 24-07, 24-08, 24-09, 24-10, 24-11, 24-12, 24-13, 24-14, 24-15, 24-16, 24-17, 24-18, 24-19, 24-20, 24-21]

actuals:
  tokens: 97800
  tasks: 12
  commits: 13
plan_head_before: a4b64b6fecfd48161264c99ddcab7ad83a3eaa56
plan_head_after: 3a90a3051e2871ae625216c6d69864863bc68130

tech-stack:
  added: []
  patterns:
    - "A proof record is judged by its contents (validateProofRecord), never by its path; closure and promotion call the same pure function over git facts"
    - "One AST scan module shared by the register checker and the proof script, so they never disagree about which test holds which claim"
    - "Self-test seams are function parameters only (check.ts hooks, set-triage hooks, revert-proof runner/removeLink/beforeApply, R9 hooks), never a flag or env var"

key-files:
  created:
    - .planning/audit/inputs/phase24-population.json
    - .planning/audit/tools/fixed-bug-scan.ts
    - test/realpath/harness/fixedBug.ts
    - scripts/check-knownbug-flips.ts
    - scripts/revert-proof.ts
    - .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh
    - .planning/phases/24-capital-safety-fixes/gate/write-gate-result.cjs
    - src/utils/envNumber.ts
    - test/unit/envNumber.test.ts
    - test/unit/envExampleSpecs.test.ts
    - .planning/phases/24-capital-safety-fixes/24-BASELINE.json
    - scripts/check-real-db-migration.ts
    - .planning/phases/24-capital-safety-fixes/r9/schema-v7.json
  modified:
    - .planning/audit/tools/check.ts
    - .planning/audit/tools/lib.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/PROTOCOL.md
    - test/realpath/harnessCapture.test.ts
    - scripts/check-commit-taxonomy.ts

key-decisions:
  - "Rule 3 (escalation) and rule 6 (AC-03) count an operator escalation only when its operator_response defers the entry to a named later phase (ESC-SCRIPTS-01 'Decide in phase 29'); the Phase 22 'Acknowledge continue' acknowledgements close nothing, so no group-A S1 can close through an acknowledgement"
  - "The population file's count must be 107 and equal ids + removals; the frozen set (ids + removals) is judged only against lib.ts's fixed count and sha256"
  - "A removal ruling is a new review-record ruling value remove-from-population, valid only for a Phase 24 frozen ID; review records accept Phase 24 population IDs"
  - "fixedBug compares BigInt as '<digits>n' text (never equal to a number or a plain decimal string), and a fixedBug call outside an it/test callback is refused, so the test that holds each claim is always known"
  - "A phase-24 fixed record's test_id may name a converted pin outside the triage folder (boot.test.ts, the scenario tests); --stage phase24 rule 7 resolves it to the file carrying the closes-finding marker and the fixedBug call"
  - "The R2 proof runs in the default worktree mode (proven on this repository by --smoke and --classify-check); --in-place stays the documented fallback only"
  - "wave-gate.sh also accepts wave 0 (no entry judged, no gate record due) as a non-committing integration check between plans"

patterns-established:
  - "Proof record shapes: finding / pinned / no-fix-commit (PROTOCOL.md section 10)"
  - "Fixes: <ID> and Pinned-by: <test file> trailer lines are read from whole lines only, with the strict cited-ID regex exported by check-commit-taxonomy.ts"

requirements-completed: [CAP-17, CAP-06, CAP-14]

coverage:
  - id: D1
    description: "Frozen population file and check.ts --stage phase24 with closure rules 1-13 (NOT-A-BUG/AC-72, duplicates, escalations, unreproduced, removals, AC-03, AC-05, AC-08, AC-49, AC-45, AC-48, containment commits, gate records), deterministic output"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --self-test (139/139; cases 65-137)"
        status: pass
      - kind: other
        ref: "check.ts --stage phase24 --through-wave 0 twice, cmp identical; RESULT PASS fail=0 pending=109"
        status: pass
    human_judgment: false
  - id: D2
    description: "fixedBug helper, its harness self-tests, the shared AST scan and the one-claim-per-test rule"
    requirement: CAP-17
    verification:
      - kind: integration
        ref: "test/realpath/harnessCapture.test.ts#realpath harness: the fixed-bug assertion (4 cases)"
        status: pass
      - kind: other
        ref: "check.ts --self-test cases 101-108"
        status: pass
    human_judgment: false
  - id: D3
    description: "set-triage.ts --phase 24 records, --status verified only on a validating proof record, duplicates and assertion edits"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "check.ts --self-test cases 109-124 ((i)-(xv) and the writer refusals)"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-06 flip gate"
    verification:
      - kind: other
        ref: "scripts/check-knownbug-flips.ts --self-test (6/6) and --head (FLIPS OK named= flipped=)"
        status: pass
    human_judgment: false
  - id: D5
    description: "R2 proof script (D-56) with content validation, pinned mode, smoke and classify checks"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "scripts/revert-proof.ts --self-test (26/26); --smoke test/realpath/triage/AUD-TX-001.test.ts; --classify-check (CLASSIFY OK red=labelled green=clean); AUD-TX-001 exit 3 and its record validates"
        status: pass
    human_judgment: false
  - id: D6
    description: "Wave gate script and GATE-RESULT.json writer"
    verification:
      - kind: other
        ref: "bash -n wave-gate.sh; write-gate-result.cjs --self-test (4/4); wave-gate.sh 0 <scratch> GATE_FAIL=0 at 3a90a30"
        status: pass
    human_judgment: false
  - id: D7
    description: "Shared numeric env parser (no consumer) and the AC-62 .env.example gate"
    requirement: CAP-06
    verification:
      - kind: unit
        ref: "test/unit/envNumber.test.ts (31 cases)"
        status: pass
      - kind: unit
        ref: "test/unit/envExampleSpecs.test.ts (6 cases)"
        status: pass
    human_judgment: false
  - id: D8
    description: "Phase 24 database baseline (drift diagnosed) and the R9 real-DB-copy check proven at schema 7"
    requirement: CAP-14
    verification:
      - kind: other
        ref: "backup-state.ts --verify 2026-11-14 VERIFY OK; verify-prod-untouched --manifest <baseline> equal"
        status: pass
      - kind: other
        ref: "check-real-db-migration.ts --self-test (7/7) and the wrapped real run (r9/schema-v7.json result pass)"
        status: pass
    human_judgment: false

duration: 87min
completed: 2026-11-14
status: complete
---

# Phase 24 Plan 02: Phase 24 Tooling Summary

**Every tool the Phase 24 fixes rely on now exists and is self-tested: the frozen 107-entry population with a wave-aware `--stage phase24` (13 closure rules), `fixedBug` with a one-claim-per-test rule, Phase 24 triage records, the AC-06 flip gate, the R2 proof at each fix's own commit (D-56) whose records are judged by content, the wave gate with `GATE-RESULT.json`, a strict env parser with no consumer, a verified database baseline, and the R9 real-DB-copy check proven at schema 7. No bot behavior changed.**

## Performance

- **Duration:** 87 min
- **Started:** 2026-11-14T17:18:12Z
- **Completed:** 2026-11-14T18:45:36Z
- **Tasks:** 12 of 12
- **Files modified:** 19 (realized diff a4b64b6..3a90a30)

## Accomplishments

- **Population and register (Tasks 1, 2, 4).** `inputs/phase24-population.json` holds the 107 SPEC entries (group H = AUD-DB-025) with group, wave (A 22, B 50, C 34, D 1, per 24-FIX-PROTOCOL.md section 12) and severity at the freeze, plus AUD-DB-026, AUD-DB-006 and AUD-BUY-020 as wave-B additions. `frozen_at_sha` is a4b64b6. The frozen set is judged against `PHASE24_FROZEN_COUNT` 107 and `PHASE24_FROZEN_IDS_SHA256` 8b5f8db2… in lib.ts. `check.ts --stage phase24` runs triage's checks as FAIL, then rules 1-13. Today: `--through-wave 0` RESULT PASS fail=0 pending=109 (AUD-SCRIPTS-002 is closed by ESC-SCRIPTS-01). Final (`D`) RESULT FAIL fail=325, as expected with nothing fixed.
- **fixedBug (Task 3).** `fixedBug(ctx, id, { claim, correct, actual })` makes one labelled `toStrictEqual` and records `{ id, claim }`. check.ts refuses a test holding two `fixedBug` calls, a call outside any `it`/`test`, and the knownBug-style location problems. The scan is shared with revert-proof.ts through `fixed-bug-scan.ts`.
- **Flip gate (Task 5).** `--head` on this tree: `FLIPS OK named= flipped=`. The wrapper verdict was untouched, ledger ok.
- **R2 proof (Tasks 6, 7).** `revert-proof.ts` finds fix commits only through `Fixes:` lines since `frozen_at_sha`, and refuses fix commits that are not consecutive. It reverses `src/ scripts/ dashboard/` in a fresh worktree of the last fix commit, then runs RED twice on each claim's own label and GREEN twice, every run through the main checkout's `verify-prod-untouched`. It unlinks the node_modules junction before removing the worktree, checks the sentinel and the main tree, and only then writes `--out`. `validateProofRecord` judges every record. check.ts closure, rule 12 pinned records, the assertion-edit rule and `set-triage.ts --status verified` all call it.
- **Wave gate (Task 8).** `wave-gate.sh 0 <scratch>` at 3a90a30 gave GATE_FAIL=0 (every step 0, `GATE-RESULT.json` verdict pass).
- **Env parser (Tasks 9, 10).** `src/utils/envNumber.ts` registers SIGINT_GRACE_MS (8000, 1..2147483647 ms) and nothing imports it. The AC-62 test passes on today's `.env.example` and fails on inline fixtures.
- **Baseline and R9 (Tasks 11, 12).** See the drift diagnosis and the R9 result below.

## Task Commits

1. **Task 1: population file and `--stage phase24`**: `0c8b819` (chore)
2. **Task 2: closure rules 1-13**: `c321dcf` (chore)
3. **Task 3: fixedBug helper and register recognition**: `5bf62b8` (test)
4. **Task 4: set-triage --phase 24 and verified promotion**: `ca40419` (chore)
5. **Task 5: AC-06 flip gate; export CITED_ID_RE**: `b3105b4` (chore)
6. **Task 6: R2 proof (D-56), content validation, pinned mode**: `5da9eab` (chore)
7. **Task 7: revert-proof --smoke (and --classify-check)**: `ff2368a` (chore)
8. **Task 8: wave gate script**: `7ede6aa` (chore)
9. **Task 9: shared numeric env parser (no consumers)**: `7b995f3` (refactor)
10. **Task 10: AC-62 .env.example spec gate**: `c60f125` (test), fixed by `3a90a30` (test; see Deviations 8)
11. **Task 11: Phase 24 database baseline**: `d00de6d` (chore)
12. **Task 12: R9 real-DB-copy migration check**: `477f712` (chore)

**Plan metadata:** the SUMMARY commit and the STATE/ROADMAP commit that follow.

## Database baseline: drift diagnosis (verbatim)

`scripts/verify-prod-untouched.ts --manifest C:/Users/jackc/crypto-snipe-bot-backups/2026-11-06/MANIFEST.json -- node -e 0` (run vpu-20261114T182246-17360-0fe75c), exit 1:

```
verify-prod-untouched: MANIFEST MISMATCH: data/bot.db-shm: sha256 live bed233e3cd45e12d51f22e6bf0bea445f0670f64278dfb1f25716ecf070519fe != manifest 2200a440727514ae2893386b094d64a6e2c5b1dbaa10a8b87067dbe09289ca70
verify-prod-untouched: MANIFEST MISMATCH: data/bot.db-shm: mtime live 2026-11-13T05:10:30.611Z != manifest 2026-05-30T00:25:58.836Z
verify-prod-untouched: MANIFEST MISMATCH: data/bot.db-wal: sha256 live e865b96761f4cc558d0aff3b1e87e787ae1b987e9629a1b5a4a3d16d560ba9f3 != manifest 70b57264ef591190515fbe9dd4427f9f606a419af6ddab83b65ee1d3449bea36
verify-prod-untouched: MANIFEST MISMATCH: data/bot.db-wal: size live 168952 != manifest 164832
verify-prod-untouched: MANIFEST MISMATCH: data/bot.db-wal: mtime live 2026-11-13T05:10:30.611Z != manifest 2026-05-30T00:25:58.836Z
verify-prod-untouched: verdict: untouched | run vpu-20261114T182246-17360-0fe75c | child exit 0 | manifest: MISMATCH | ledger: not required
```

- **Drifted paths:** `data/bot.db-wal` and `data/bot.db-shm` only. `data/bot.db` and the file listing equal SAFE-01. So there was no stop: the plan stops only when another file or `bot.db` itself differs.
- **Explanation:** the -wal grew by 4120 bytes, one 4096-byte page frame plus its 24-byte frame header. Both files were last written at 2026-11-13T05:10:30Z, which is 00:10 local: the D-54 preflight run (importing src/utils/db.ts writes `user_version`).
- **New baseline:** `C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14`. It was written by `backup-state.ts` under the wrapper (run vpu-20261114T182300-3456-0b0922, untouched): 17 entries, MANIFEST sha256 27a71676…, archive sha256 972af9ad…. `--verify` reported VERIFY OK, and the live `data/` equals its manifest.
- **Table comparison:** the six tables of the SAFE-01 copy and the new copy are equal row for row: chain_state 1, exit_state 0, lp_baseline 1, pause_state 1, sqlite_sequence 1, trades 2; `user_version` 7 on both. This was checked on raw-byte copies in a work folder under the backup root, which was then deleted, under `--manifest` (untouched, equal). `24-BASELINE.json` records all of this.

## R9 at schema 7 and the D-37 / D-30 counts

`verify-prod-untouched --manifest <baseline> -- check-real-db-migration.ts --expect-version 7 --out r9/schema-v7.json` (run vpu-20261114T182920-22016-e201cb, untouched, equal):

`R9 PASS schema 7 -> 7 (expect 7); tables 6, rows equal true, risk facts equal true, kill switch unchanged true, second migration unchanged true, older build skipped-no-step; trades rows with no dex_name 0 (0 still held); open positions 0; work folder removed true`

- **D-37:** 0 trades rows lack `dex_name`, and 0 of them are held, so no D-37 notice is needed today. 24-17 re-runs R9 at its own step.
- **D-30:** 0 open positions, so nothing needs re-baselining today.
- **AC-57's older-build refusal** is skipped here (no step ran from 7 to 7). It is exercised by the self-test: a user_version 6 copy is refused with `DB_REFUSED_NEWER_SCHEMA`, and a stand-in guard that does not refuse fails naming AC-57.

## Smoke proof and the proof mode the gates use

- `revert-proof.ts --smoke test/realpath/triage/AUD-TX-001.test.ts`: the run took 3.6 s, and 8 s wall time including worktree creation and removal. Result 2/2 passed, verdict untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0, `MAIN NODE_MODULES OK`, and no worktree left. This proves research assumption A7: Vitest and the rails run in a worktree with a junctioned node_modules.
- `revert-proof.ts --classify-check` output:
  ```
  CLASSIFY red: exit 1, raw ["HARNESS-SELFTEST classify green=skipped","HARNESS-SELFTEST classify red=failed","unrelated passing test=skipped"], classified {"total":1,"failed":1,"passed":0,"skipped":0,"labelledClaims":["classify-red"],"unlabelledFailures":[],"fileErrors":[]}
  CLASSIFY green: exit 0, raw ["HARNESS-SELFTEST classify green=passed","HARNESS-SELFTEST classify red=skipped","unrelated passing test=skipped"], classified {"total":1,"failed":0,"passed":1,"skipped":0,"labelledClaims":[],"unlabelledFailures":[],"fileErrors":[]}
  CLASSIFY OK red=labelled green=clean
  MAIN NODE_MODULES OK (node_modules/vitest/package.json 7b66d1ea8236)
  ```
  As plan check round 1 predicted, Vitest reports the unselected tests of a shared file as `skipped`. They are ignored, and the selected ones are classified exactly.
- **Proof mode for the gates: the default worktree mode.** `--in-place` is documented in the usage header as the fallback only.

## Gates run (Node 22.16.0)

- **Full railed suite** (unit + integration + realpath, parallel, through `wave-gate.sh 0`, so wrapped by `verify-prod-untouched --manifest <baseline> --require-ledger --expect-projects unit,integration,realpath --report`): **217 files, 1645 passed, 0 failed, 0 skipped** (unit 1008, integration 264, realpath 373). 0 unhandled errors. Wall time 235 s. Manifest equal, ledger ok, ledger run `vpu-20261114T183656-18872-48f63f`: **nonLoopbackAllowed 0, telegramAllowed 0**. The suite grew from 215/1604 by envNumber (31) and envExampleSpecs (6) plus 4 harness cases.
- **Gate steps at 3a90a30:** tsc ×3 clean; check-recordings-compared PASS (tracked 130, compared 130); check-realpath-mocks 0 violations (110 files); check-vi-mock-paths 0 violations (660 calls); census 24 sites (locked 10, unlocked 13, dead 1), floor 24, 0 problems; red-proof-conversions `MANIFEST-OK rows 36 files 11 guards 1`; check-commit-taxonomy RESULT PASS; `check.ts --stage triage` PASS; `--stage phase24 --through-wave 0` PASS; `src scripts dashboard` clean; GATE_FAIL=0. `--stage partial` and `--stage consolidation` also PASS.
- **Self-tests:** check.ts 139/139, revert-proof 26/26, check-knownbug-flips 6/6, write-gate-result 4/4, check-real-db-migration 7/7.
- **Guard mutations** (each applied to a scratch copy and the file restored byte for byte): with revert-proof's sentinel check disabled, the link-following case fails. With its worktree removal skipped, every proof case fails with `WORKTREE NOT REMOVED`. With R9's finally-block deletion skipped, the forced-throw case fails.
- **Timing:** my new tests are well under their limits: envNumber slowest 9 ms, envExampleSpecs slowest 13 ms, the four fixedBug harness cases a few ms each, all against a 5 s / 15 s testTimeout. The slowest existing tests are well inside their own limits: signingCensusGate 107 s of 240 s, commitTaxonomyGate 97 s of 240 s, recordingsComparedGate 75 s of 240 s, backupState 59 s of 230 s, processLock 42 s.
- **AC-10 repeatability:** envNumber.test.ts, envExampleSpecs.test.ts and harnessCapture.test.ts ran three times under the wrapper with the JSON reporter. Each run had 62 tests, all passed, with identical titles, statuses, fixedClaims and knownBugs records.
- `git status --porcelain src scripts dashboard` is empty, and no `csb-proof-` worktree or `r9-work-` folder remains.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Task 1 needed part of Task 4's triage schema**
- **Found during:** Task 1. Case (a) "an entry fixed with a proof file passes" cannot pass while the triage schema refuses `phase: "24"` (check.ts:415).
- **Fix:** Task 1 accepted phase "24" with a minimal phase-24 `fixed` branch (proof path, no rail_test). Task 2 added the phase-24 `unreproduced` route rule 4 needs. Task 4 completed the rest as planned.
- **Committed in:** 0c8b819, c321dcf.

**2. [Rule 2 - Missing critical] Escalation closure narrowed to an operator deferral**
- **Issue:** read literally, rule 6 (AC-03) accepts "an escalation reference with an operator response". Every group-A S1 carries a Phase 22 area-batch escalation whose response is "Acknowledge continue" (ESC-BUY-02, ESC-EXIT-01 and others). So read literally, AC-03 could pass with every S1 still open.
- **Fix:** rules 3 and 6 accept an escalation only when its `operator_response` defers the entry to a named phase above 24. A duplicate of a closed entry is also covered. The self-tests show "Acknowledge continue" closes nothing (case 77).
- **Committed in:** c321dcf.

**3. [Rule 1 - Bug] The count rule conflicted with removals**
- **Issue:** "count must equal 107" and "count must equal ids.length" cannot both hold once a removal exists.
- **Fix:** `count` must be 107 and equal ids + removals. The frozen-set hash check covers ids ∪ removals.
- **Committed in:** c321dcf.

**4. [Rule 2 - Missing critical] A ruling value for removals**
- **Issue:** rule 5 needs a review record whose rulings name a removed ID, but review rulings allowed only not-a-bug and keep-open, and keys had to be Phase 23 population IDs.
- **Fix:** added `remove-from-population` (Phase 24 frozen IDs only). Review records accept Phase 24 population IDs. A responded removal ruling whose ID is still in `ids` fails. Case 44's expected message text was updated to match.
- **Committed in:** c321dcf.

**5. [Rule 2 - Missing critical] fixedBug strictness**
- **Fix:** BigInt compares as "<digits>n" text, so a BigInt never equals a number or a plain string, which plain text storage would allow. A `fixedBug` call outside an `it`/`test` callback is refused, because a helper could otherwise run claims in several tests unseen.
- **Committed in:** 5bf62b8.

**6. [Rule 3 - Blocking] A shared scan module**
- **Issue:** the plan has check.ts import from revert-proof.ts. A test-scan module inside either file would make the import circular.
- **Fix:** new `.planning/audit/tools/fixed-bug-scan.ts`, imported by both.
- **Committed in:** 5bf62b8.

**7. [Rule 3 - Blocking] Interim proof judge and self-test seams**
- **What:** Task 4 needed a contents judge before Task 6 existed. `lib.ts proofFileProblems` (exists, JSON, ID) served until Task 6 replaced it with `validateProofRecord` everywhere and removed it.
- **Also:** set-triage.ts gained a `hooks` function parameter (injected proof facts) and `--repo`. A phase-24 fixed record's `test_id` may name a converted pin outside the zone, and set-triage requires `--test-id` for phase-24 fixed and confirmed records.
- **Committed in:** ca40419, 5da9eab.

**8. [Rule 1 - Bug] The AC-62 test tripped the spawn-site gate**
- **Found during:** the first full railed suite. 1 failure: `test/unit/rails/spawnSites.test.ts` flagged `test/unit/envExampleSpecs.test.ts:66 call to exec()`, because the gate accepts `.exec()` only on a RegExp literal or a listed receiver name.
- **Fix:** `String.match` with the same regex. The second full run had 0 failures.
- **Committed in:** 3a90a30.

**9. [Rule 3 - Blocking] Ancestry without merge-base**
- **Issue:** the acceptance check forbids `merge-base` on any non-comment line of revert-proof.ts.
- **Fix:** ancestry is `git rev-list --max-count=1 <a> ^<b>` being empty for an existing commit.
- **Committed in:** 5da9eab.

**10. Additive cases and small widenings**
- `wave-gate.sh` accepts wave `0`.
- `write-gate-result.cjs --self-test` has 4 cases (plus a CLI case). check-knownbug-flips has 6 (plus trailer parsing). revert-proof has 26. R9 has 7 (plus a leftover-sweep case).
- `EnvNumberError` adds ", not 0" when 0 is inside [min, max] but not allowed.
- check.ts's corrected-fixture case covers the four Phase 22/23 stages; phase24 has its own cases.

---

**Total deviations:** 10 (2 Rule 1, 4 Rule 2, 3 Rule 3, 1 additive). **Impact on plan:** every rule the plan names exists with pass and fail cases. The deviations close gaps the literal text left open (deviations 2 and 4), or make a step possible (deviations 1, 6, 7 and 9). No bot behavior changed: the one src/ file has no consumer.

## Issues Encountered

- **Backgrounded runs:** both full-suite gate runs were moved to the background by the harness after 180 s. I waited for each output file to show `GATE_FAIL=` without starting other work. Run 1 failed one test (deviation 8, fixed). Run 2 was green.
- **Recordings stderr line:** the flip gate's `--head` run printed `[recordings] VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token`. My shell sets no such variable. Run alone, recordingsGuard.test.ts prints the same line: its WR-36 cases set a dead switch value on purpose. It is expected output, not caused by this plan.
- **Leftover probe folders (AUD-DB-025):** the OS temp folder holds 77 `csb-db-probe-*` folders, dated 2026-11-09 to today. I hashed their main files only, without opening them: none is a copy of the real database. Each full-suite run adds exactly one (my two runs added 18:32:48Z and 18:38:42Z, and the orchestrator's earlier runs left 12:04 and 12:12 local). The cause is `test/integration/dbGuards.test.ts` "a failed temp-copy cleanup does not turn a good probe into a failure (review WR-04)". It stubs `rmSync` to throw EBUSY on purpose and never removes the folder the probe then leaves, which holds its `0xabc` fixture row. This is AUD-DB-025's failed-cleanup path, forced by a test, so no new registration. **For 24-06:** its AC-65 work should sweep these, and should make that test remove what it forces to stay behind.
- **Mutation run leftovers:** the guard-mutation run with worktree removal disabled left 17 `csb-proof-*` folders in the OS temp folder, whose junctions pointed at the deleted fixture repos. I removed them by unlinking each junction first (lstat check, non-recursive; every target checked to be a self-test fixture), then the folder. The main node_modules stayed intact. An earlier mutation attempt (`wt && false`) was a TypeScript type error and never ran, so I re-did it with a type-safe mutation.
- **Five tables, then six:** the plan counts six tables. My first comparison excluded `sqlite_*` tables and found five. The sixth is `sqlite_sequence`, and the comparison was re-run including it.

## For the orchestrator

1. **`check.ts --stage phase24 --through-wave <W>` between plans.** Your reading is right: `0` until 24-08 passes, then `A` until 24-15, `B` until 24-20, `C` after it (`D` only at 24-21's final check). The semantics:
   - `--through-wave W` FAILs an unclosed entry of a wave at or before W. Closed means fixed with a proof record that validates, and proof records are written only by the gate plans.
   - It requires a passing `proofs/wave-<w>/GATE-RESULT.json` for every wave strictly before W.
   - It FAILs a converted assertion edited after its proof until the next gate records the edit.
   - Rules 10-12 run at every W, `0` included. After each fix plan, `--through-wave 0` already catches a fix committed before its card's ruling, missing card or D-xx citations, and a containment commit with no `Pinned-by:` trailer.
   - Unreproduced candidates stay PENDING below D.
   - Running `A` before 24-08 fails by design, because the wave-A proofs do not exist yet.
2. **`wave-gate.sh <W> <scratch outdir>` as your integration gate.** It is safe for non-gate plans with **W = 0**. It writes only under `<outdir>` (plus the rails ledger and Vitest temp files in the OS temp folder, as every railed run does), commits nothing, and reads `data/` only as raw bytes through the wrapper. Run at 3a90a30 it gave GATE_FAIL=0 in about 5 minutes, and the harness backgrounded it after 180 s.
   - With W = A, B or C before that wave's gate plan, only the `check.ts --stage phase24 --through-wave <W>` step fails, by design. Every other step means the same as at 0.
   - Never copy its `GATE-RESULT.json` into `proofs/` outside a gate plan.
   - Its full-suite step fails if the live `data/` no longer equals the 24-BASELINE manifest. That is the D-54 data-change signal: diagnose it, never refresh the baseline to make it pass.
   - Each run leaves one `csb-db-probe-*` folder in the OS temp folder (see Issues).
3. **Ledger file names (AUD-TESTI-030).** Nothing built here derives a ledger file name from a pid. The flip gate, revert-proof's runner and the wave gate take the run summary path from the wrapper's verdict line and read its counters. `write-gate-result.cjs` records `summaryPath` and `summarySha256`.

## Known Stubs

None that block the plan's goal. These tables are empty by design, each filled by its owning fix in that fix's own commit (24-FIX-PROTOCOL.md sections 6 and 7):
- `CHAIN_ENV_NUMBER_SPECS` and `ENV_RULE_KEYS` in src/utils/envNumber.ts (24-09 and 24-11 add keys).
- `R9_ASSERTIONS` and `R9_RISK_FACTS_CHANGED_BY` in scripts/check-real-db-migration.ts (each schema step adds its entry).

## Severity changes and new registrations

None. No finding was registered or regraded. The probe leftovers belong to AUD-DB-025 (see Issues).

## STATE.md lines this plan changes

None of the existing Blockers/Concerns, Operating Notes or Decisions lines states a fact this plan's work changes, so all are kept as they are. One Decisions line is added for this plan.

## User Setup Required

None.

## Next Phase Readiness

- Ready for 24-03. Its new RED tests must be one claim per test. `set-triage.ts --phase 24 --outcome confirmed|NOT-A-BUG|unreproduced|duplicate` is in place.
- **For every fix plan:** run `scripts/check-knownbug-flips.ts --head` after each fix commit. Record `fixed` with `--phase 24 --test-id <ID> --proof .planning/phases/24-capital-safety-fixes/proofs/wave-<W>/<ID>.json`. Run `revert-proof.ts <ID>` at the end of the plan.
- **For 24-08:** `revert-proof.ts <ID> --out ...`, then `--validate <file> --id <ID>`, then `set-triage --status verified`. Copy the gate's `GATE-RESULT.json` into `proofs/wave-A/`.

## Self-Check: PASSED

- FOUND: every file in key-files.created, at HEAD 3a90a30.
- FOUND commits 0c8b819, c321dcf, 5bf62b8, ca40419, b3105b4, 5da9eab, ff2368a, 7ede6aa, 7b995f3, c60f125, d00de6d, 477f712 and 3a90a30, each an ancestor of HEAD.
- Every task's verify and acceptance checks were re-run on the committed tree and PASS. The plan-level verification is covered by the gate run and the self-tests above.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-14*
