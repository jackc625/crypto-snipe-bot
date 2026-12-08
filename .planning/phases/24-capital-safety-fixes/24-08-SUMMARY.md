---
phase: 24-capital-safety-fixes
plan: 08
subsystem: audit-gate
tags: [wave-gate, revert-proof, validateProofRecord, set-triage, mutation-sweep, census, GATE-RESULT, D-56, D-61]
status: complete

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-02: revert-proof.ts --validate, set-triage --status verified, wave-gate.sh, write-gate-result.cjs; 24-05, 24-06, 24-07: the 25 Wave A fixes with committed author proof records and the 3 pinned containment records"
provides:
  - "Every Wave A entry (25) verified on a validated author record; proofs/wave-A/RERUN.md (validation lines, containment review, 21 mutation-sweep lines, assertion-edit review)"
  - "proofs/wave-A/GATE-RESULT.json: the Wave A gate record at e8cc1a7 (GATE_FAIL=0, 1874/1874, ledger vpu-20261116T151605-7256-627ba1)"
  - "AUD-TESTI-033 registered (S4, owner Phase 29)"
  - "check.ts --stage phase24 --through-wave A PASS on the merged tree; from now on the orchestrator's through-wave value is A"
affects: [24-09, 24-10, 24-11, 24-12, 24-13, 24-14, 24-15, 24-21, 29]

actuals:
  tokens: 32000    # chars/4 over git diff cf850f8..6eeb725 (127850 chars)
  tasks: 3
  commits: 4
plan_head_before: cf850f8cc972c1a124f2417d57ad69639e92691b
plan_head_after: 6eeb725cd1184c01b6afe5e44a2ed3a66c440cce

tech-stack:
  added: []
  patterns:
    - "A wave gate under D-61 validates each author record and shows the validator refuses altered copies, rather than re-running proofs"
    - "Author-only named-mutation REDs are re-run by the gate agent in scratch worktrees (main node_modules junctioned, every run through the main checkout's verify-prod-untouched), never committed"

key-files:
  created:
    - .planning/phases/24-capital-safety-fixes/proofs/wave-A/RERUN.md
    - .planning/phases/24-capital-safety-fixes/proofs/wave-A/GATE-RESULT.json
    - .planning/audit/findings/AUD-TESTI-033.json
  modified:
    - .planning/audit/findings/ (25 Wave A findings, status fixed -> verified)
    - .planning/audit/sweep/contrib-PHASE24.json
    - .planning/audit/AUDIT-FINDINGS.md

key-decisions:
  - "24-08 (D-61): no Wave A proof was re-run; all 25 finding records and 3 pinned records printed PROOF VALID, so each finding was promoted to verified on its validated author record (set-triage re-validates before writing)"
  - "24-08: the plan's lending, promotion and upgrade mutation sweeps were run (21 cases, scratch worktrees at 5f5fedf and 86d0ab6): every case fails on its own assertion under its named mutation and passes unmutated; nothing returned as a defect"
  - "24-08: no converted Wave A assertion was edited after its proof (check.ts finds none); the named edits (AUD-TX-012 details, AUD-TX-006, AUD-TX-002, AUD-API-002) are out of step 4a's scope or equivalent; no assertion-edit record written"
  - "24-08: census 24 sites = floor 24 (two runs identical), so no ratchet commit; the only unlocked src row is AUD-BUY-007's (Wave B)"

patterns-established:
  - "RERUN.md lines: '- <ID>: PROOF VALID ...' per entry, one line per containment commit, '- lending-mutation', '- promotion-mutation', '- upgrade-mutation' per guard"

requirements-completed: [CAP-17, CAP-05, CAP-10, CAP-11, CAP-13, CAP-18]

coverage:
  - id: D1
    description: "Every Wave A entry's committed author R2 record re-judged by a non-author agent (PROOF VALID x25, pinned x3) and the validator shown to refuse altered copies"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js scripts/revert-proof.ts --validate .planning/phases/24-capital-safety-fixes/proofs/wave-A/<ID>.json --id <ID> (25 IDs) and --validate pinned-*.json (3)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The 25 Wave A findings promoted fixed -> verified through set-triage --status verified"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "node -e status check of every Wave A finding (0 not verified); check.ts --stage phase24 --through-wave A RESULT PASS fail=0 pending=86"
        status: pass
    human_judgment: false
  - id: D3
    description: "Named-mutation REDs of the D-57 lending cases (11), the promotion cases (5) and the AUD-EXIT-014 upgrade guards (5) re-run by a non-author"
    requirement: CAP-10
    verification:
      - kind: integration
        ref: "scratch mutation sweep (RERUN.md '- lending-mutation', '- promotion-mutation', '- upgrade-mutation' lines; 21 RED on own assertion, unmutated 32/32, 21/21, 7/7)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Full railed suite and every gate step at the gate head (AC-11, AC-73, AC-74), committed as GATE-RESULT.json"
    requirement: CAP-05
    verification:
      - kind: other
        ref: "bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <scratch>/gate-A (GATE_FAIL=0, 253 files, 1874/1874)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Census floor equals the measured signing-site count; two census runs identical (AC-63, AC-64)"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "scripts/check-signing-census.ts twice, cmp identical; floor 24 = measured 24; --check-floor-history 0 problems"
        status: pass
    human_judgment: false

duration: 43min
completed: 2026-11-16
---

Executed by a fresh executor agent that executed none of plans 24-05, 24-06 and 24-07 (nor any other Phase 24 plan), per 24-FIX-PROTOCOL.md section 10 step 1 and AC-15 as amended by D-61.

# Phase 24 Plan 08: Wave A Gate Summary

**Wave A is closed: all 25 entries' author proof records (plus the 3 pinned containment records) re-judged PROOF VALID by a non-author and promoted to `verified`, the 21 author-only named-mutation guards re-run RED in scratch worktrees, the full railed suite green at the gate head (GATE_FAIL=0, 1874/1874, nonLoopbackAllowed 0, telegramAllowed 0) with its GATE-RESULT.json committed, and `check.ts --stage phase24 --through-wave A` PASS. One S4 test-quality finding (AUD-TESTI-033) was registered.**

## Performance

- **Duration:** 43 min
- **Started:** 2026-11-16T14:44:28Z
- **Completed:** 2026-11-16T15:27:30Z
- **Tasks:** 3 of 3
- **Files modified:** 30 (git diff cf850f8..6eeb725), all under .planning/
- **Commits:** 4 before this SUMMARY (measured: `git rev-list --count cf850f8..6eeb725`)

## How D-61 changed this plan

The operator's test-run ruling D-61 (24-CONTEXT.md "### Rulings on test runs", option 4) makes the author's proof record the one that counts; the gate validates records and re-runs a proof only when its record is missing or invalid. So, as the orchestrator's plan notes directed:
- **Task 1 (tracer)** validated AUD-TX-001's record and showed the validator really re-judges it: five altered copies in a scratch folder outside the repo (a dropped RED label, a changed test-file hash, a failed GREEN run, a moved provedAt, a non-zero rail counter) and the unaltered copy validated as another ID were each refused; the unaltered copy validated. Then AUD-TX-001 was promoted. Tracer gate: interactive run, `human_verify_mode` end-of-phase, automated-only verify, re-run green: expanded.
- **Task 2** validated every other record and promoted each; no record was missing or invalid, so **no proof was re-run**.
- **Task 3** ran the gate exactly once.

## Accomplishments

- **Records (25 + 3).** Every Wave A entry: the population's 23 wave-A IDs (AUD-EXIT-020 included since 4c990f4) plus the additions AUD-TX-031 and AUD-ANTIRUG-026, against the 28 committed records the orchestrator listed. None missing. Every one printed `PROOF VALID <ID> provedAt=<sha>`, and so did the three pinned records 090b5bb, de3e87a and cf29817. No Wave A entry was closed without a fix commit (AC-13), and none is unreproduced.
- **Promotion.** All 25 findings went `fixed -> verified` through `set-triage.ts --id <ID> --phase 24 --outcome fixed --status verified --proof <file>`, which re-validates the record before it writes. Every diff is the single status line.
- **Containment review.** The three containment commits are exactly the wave's behavior commits that change src/, scripts/ or dashboard/ with no `Fixes:` trailer. Each has a `Pinned-by:` trailer and a validating pinned record. Their diffs match D-01 (090b5bb, de3e87a) and D-63 (cf29817). No commit has neither trailer.
- **Mutation sweep.** 21 guards were re-run by a non-author in scratch worktrees: the eleven D-57 lending cases at 5f5fedf, (p1)-(p5) and the five AUD-EXIT-014 upgrade guards at 86d0ab6. Every one failed on its own assertion under its named mutation and passed unmutated (railed; every run verdict untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0). The main node_modules and main tree were unchanged after each group, and no worktree was left.
- **Assertion-edit review (step 4a).** No converted Wave A assertion was edited after its proof. The named edits are judged in RERUN.md. None is weaker, and none needs an `--assertion-edit` record.
- **Gate.** GATE_FAIL=0 at e8cc1a7. The record is committed unchanged as `proofs/wave-A/GATE-RESULT.json`.
- **Census.** 24 signing sites = floor 24, so no ratchet. The registers were re-rendered.

## Task Commits

1. **Task 1: validate the first Wave A record (tracer) and promote AUD-TX-001**: `8515b73` (docs)
2. **Task 2: validate and promote every other entry, containment review, mutation sweep, assertion-edit review**: `890b248` (docs, AUD-TESTI-033 registration) and `e8cc1a7` (docs, RERUN.md and the 24 promotions)
3. **Task 3: Wave A gate, census, renders**: `6eeb725` (docs; no census ratchet commit was due)

**Plan metadata:** this SUMMARY's commit and `docs(24-08): record plan progress and decisions in STATE and ROADMAP` follow.

## Wave gate (one run, D-61 e)

`bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/gate-A` in the foreground (the harness moved it to the background after 180 s; I waited for its output without starting other work):
- **GATE_FAIL=0**; HEAD e8cc1a7ec95e131036f78ecceb07137404377746 (the Task 2 commit; only docs changed after it: 6eeb725 and this SUMMARY).
- tsc x3 clean (tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json).
- Full railed suite under `verify-prod-untouched --manifest C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json --require-ledger --expect-projects unit,integration,realpath`: **253 files, 1874 passed, 0 failed, 0 skipped** (unit 1119, integration 267, realpath 488). Wall time 245 s. Verdict **untouched**, manifest **equal**, ledger **ok**, run **vpu-20261116T151605-7256-627ba1**, **nonLoopbackAllowed 0, telegramAllowed 0**. No unhandled-error section in the log; the only "unhandled" match is a test title (notifierRefusal.test.ts).
- check-recordings-compared --run-log, check-realpath-mocks, check-vi-mock-paths, census, red-proof-conversions --check-manifest, check-commit-taxonomy, check.ts --stage triage and `--stage phase24 --through-wave A` (RESULT PASS fail=0 pending=86) all exit 0; src/scripts/dashboard clean.
- GATE-RESULT.json: verdict pass, report sha256 779d926b48dedaf028b90c21b044aaacb6aa5679b42543b9393b7a0f8d8178e1, ledger summary sha256 120a306346e310f82d4bbfa707d3d2db4951b3adb6d68897b17373491af031ab.
- The code tree is the one 24-07's end gate ran at d7e304d (only docs changed since), and the counts are identical (253 files, 1874 tests). The slowest tests are inside their explicit limits. For example: signingCensusGate 91 s of 250 s; AUD-EXIT-011 fallback floor 43 s of 240 s; AUD-EXIT-003 zero-entry 36 s of 90 s.

## Census (AC-63, AC-64)

`check-signing-census: 24 transaction-signing sites (locked 10, unlocked 13, unknown 0, dead 1), floor 24 ... 0 problem(s)`, two runs byte-identical (cmp), and the floor equals the measured count. The unlocked rows are the 12 AUD-SCRIPTS-002 script rows plus the one src row, `src/utils/tokenSafety.ts simulateSell` (AUD-BUY-007, Wave B). The dead row is `src/bot.ts` maybeApproveForChain (AUD-BUY-007). `--check-floor-history`: 0 problems.

## Register checks at the end (HEAD 6eeb725)

- `check.ts --stage phase24 --through-wave A`: **RESULT PASS stage=phase24 through=A fail=0 pending=86**.
- `--through-wave B`: RESULT FAIL fail=53 pending=33, by design (Wave B is not done). Every FAIL is a wave-B entry, and none is a missing gate record: the committed wave-A GATE-RESULT.json satisfies rule 13 for B.
- check.ts partial, consolidation and triage PASS (after the AUD-TESTI-033 registration).
- check:commits RESULT PASS. `git status --porcelain src scripts dashboard` is empty.

## Decisions Made

See key-decisions.

## Deviations from Plan

1. **D-61 replaces the proof re-runs (orchestrator plan notes; 24-FIX-PROTOCOL.md section 10 as amended).** The plan's Tasks 1-2 re-run each proof. Here each author record was validated instead, and none was re-run, because none was missing or invalid. The plan's Task 1 commit subject "independent re-run" became "record validation and promotion", which is what happened.
2. **Task 3's verify embeds a second `wave-gate.sh A` run.** It was not run a second time (D-61 e: exactly one full railed run; the orchestrator checks this run's GATE-RESULT.json). Every other part of that verify passed on the committed tree: the GATE-RESULT field check, the two census runs with cmp, and the floor-equals-measured test.
3. **The mutation forms are my own constructions of the author's named mutations.** They are listed verbatim in RERUN.md and were applied only in scratch worktrees.
   - Two cases differ in shape from the author's recorded RED, though each still fails on the case's own assertion. The remainder-sell-fails case fails at the `exit_status` assertion, one assertion after the author's alert-count failure. The (ii) case's first form timed out; see deviation 4.
   - The "own result" and "skips failed-held" mutations need state across files (exitManager and exitEngine), so they use a scratch-only `globalThis` flag.
4. **[Rule 1/anomaly] Lending case (ii), first mutation form timed out.** "finishTakerTurn releases an unsettled grant with a plain release and returns" never re-queues the lender. The case then failed by Vitest's 15 s timeout (STACK_TRACE_ERROR at the `it()` line), not on an assertion.
   - **Diagnosis:** the case awaits the lender through `settle()` (Promise.allSettled, no bound) before asserting.
   - **Resolution:** the settled-path form of the named mutation reproduces the author's exact RED (`expected null to deeply equal { status: 'unused' }`).
   - The timeout shape was registered as AUD-TESTI-033 (below), not waived.
5. **`git status --porcelain` was not empty at the start.** It held the operator's own uncommitted `.planning/config.json` and `.planning/state.json` changes, which the dispatch says to leave modified and unstaged. Nothing else was dirty, and neither file was staged.

**Total deviations:** 5 (2 ordered by D-61 and the orchestrator, 1 method record, 1 diagnosed anomaly with a registration, 1 recorded fact). **Impact:** every Wave A closure rests on a validated record and a green gate head. No code changed.

## Severity changes and new registrations

Standing instruction (2026-11-11, verbatim): "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading".

- **AUD-TESTI-033 (new, S4, test quality, capital none, class C07, no card, owner Phase 29, related AUD-TESTI-029; commit 890b248).** Five D-57 lending cases in test/realpath/nonceLock.test.ts ((i), (ii), (iii), (vii), (xi)) await the lender with no bound (`settle()`, :737-740). So a lock change that never gives the lender its lock back fails them by the 15 s test timeout, not on their own assertion, and the timed-out body runs on into the next test (AUD-TESTI-029).
  - The guards keep their RED, so nothing can pass unseen; only the failure's diagnosis is lost.
  - Recommendation: give `settle()` a bounded fake-time window, as (iv), (viii) and (ix) do (Phase 29, or 24-12 when it extends these cases).
- No severity of an existing finding changed.

## Issues Encountered

- Three long commands (the 28 validations, the 24 promotions, the gate) were moved to the background by the harness after 120-180 s. Each time I waited for its output to complete with an until-loop, starting no other run, and each completed (exit 0).
- Warning lines: none of this plan's runs produced an unexpected one. The mutation runs fail on purpose.

## For the orchestrator

- **Through-wave value:** from now on it is A. `check.ts --stage phase24 --through-wave A` passes at 6eeb725, and `--through-wave B` will pass only after 24-15.
- **Gate head:** e8cc1a7, GATE_FAIL=0. Only docs changed after it: 6eeb725 (GATE-RESULT.json and renders), this SUMMARY, and the STATE/ROADMAP commit.
- **Outdir:** C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/gate-A. The mutation-sweep logs and results are in that scratchpad's `mut/` folder, and the tool is `mutation-sweep.cjs` there.
- **For 24-12:** AUD-TESTI-033's recommendation applies to the lending cases it extends.

## STATE.md lines this plan changes

None of the Blockers/Concerns or Operating Notes lines states a fact this plan's work changes, so all are kept as they are. The AUD-DB-025 and AUD-ANTIRUG-025 lines say "fixed by 24-06/24-07", which stays true; those findings are now also verified. The deliberate-buy rule waits for AUD-BUY-001 (24-13). One Decisions line and the metrics row are added through the state tools.

## User Setup Required

None.

## Next Phase Readiness

Wave A is closed, and Wave B (24-09 onward) may start. No blocker.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-16*

## Self-Check: PASSED

- FOUND: .planning/phases/24-capital-safety-fixes/proofs/wave-A/RERUN.md, proofs/wave-A/GATE-RESULT.json, .planning/audit/findings/AUD-TESTI-033.json.
- FOUND commits 8515b73, 890b248, e8cc1a7, 6eeb725, each an ancestor of HEAD.
- Acceptance criteria re-checked on the committed tree:
  - Task 1: AUD-TX-001 PROOF VALID and verified.
  - Task 2: RERUN.md names all 25 entries and starts with the identity line. It has 11 / 5 / 5 lending / promotion / upgrade lines. The three pinned records validate, and 0 Wave A findings are not verified. check.ts through A PASS.
  - Task 3: GATE-RESULT.json verdict pass, wave A, 40-hex head, both hashes 64-hex, rail counters 0. Census floor 24 = measured 24, and the two runs are identical. Renders committed.
