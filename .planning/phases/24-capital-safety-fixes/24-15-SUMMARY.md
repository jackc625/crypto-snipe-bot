Executed by an agent that executed none of plans 24-09, 24-10, 24-11, 24-12, 24-13 and 24-14 (the plan 24-15 Wave B gate executor, a fresh agent, AC-15; 24-FIX-PROTOCOL.md section 10 step 1). This agent changed no `src/`, `scripts/*.ts` or `dashboard/` file.

---
phase: 24-capital-safety-fixes
plan: 15
subsystem: testing
tags: [wave-gate, revert-proof, proof-validation, promotion, census, repeatability, ac-35, deliberate-buy, runbook]

requires:
  - phase: 24-capital-safety-fixes (plans 24-09..24-14)
    provides: Wave B fix commits, their committed R2 author records (54) and pinned containment records (4)
  - phase: 24-capital-safety-fixes (plan 24-08)
    provides: the Wave A gate record and the verified AUD-ANTIRUG-025 (AC-35's second premise)
provides:
  - All 54 Wave B entries validated (PROOF VALID) and promoted to verified; the 4 pinned containment records validated
  - proofs/wave-B/GATE-RESULT.json (wave B, verdict pass, at 94e7de2) and proofs/wave-B/RERUN.md
  - The AC-10 three-times repeat run over the wave's 102 new and converted test files (677/677 each run, identical)
  - Census floor ratcheted to the measured 24 (zero unlocked src/ sites)
  - AC-35: STATE.md's interim "no deliberate buy" rule lifted and replaced by the run command line
  - going-live.md section 7 (db:init / db:upgrade, never delete data/) and section 10 (typed confirmation, D-70) corrected
  - AUD-TESTI-037 registered (S4, Phase 29)
affects: [24-16, 24-17, 24-18, 24-19, 24-20, 24-21, phase-29]

actuals:
  tokens: 26934
  tasks: 3
  commits: 7
plan_head_before: 59a18239e066faa4344b44ca98b57f61684f2ec2
plan_head_after: 49f8a5787989a10c2023b178fe09f56491bc02b1

tech-stack:
  added: []
  patterns:
    - "Wave gate under D-61/D-68: validate every author record, promote on the validated record, one full gate run, AC-10 once over the wave's listed test files"

key-files:
  created:
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/RERUN.md
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/GATE-RESULT.json
    - .planning/audit/findings/AUD-TESTI-037.json
  modified:
    - .planning/audit/findings/ (54 Wave B entries fixed -> verified)
    - scripts/signing-census-exceptions.json (floor 22 -> 24)
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/audit/sweep/contrib-PHASE24.json
    - .planning/STATE.md
    - docs/operations/going-live.md

key-decisions:
  - "D-83: the gate runs at W=B (plan Task 3 and its verify name wave B; section 10 step 2 runs check.ts at the wave being closed), not W=A"
  - "D-84: Wave B is 54 entries: the plan's 53 plus AUD-ANTIRUG-027 (joined by D-66, listed in phase24-population.json); all 54 validated and promoted"
  - "D-85: STATE.md says the two findings are proven by their authors' R2 records and validated by the independent gates (24-08, 24-15) under D-61, not 'independently re-proven' as the plan's pre-D-61 wording had it"
  - "D-86: census floor set to the measured total of transaction-signing sites (24), as the exceptions file defines floor and the plan's verify checks, not AC-64's literal 'locked-site count' (12)"
  - "D-87: AC-10 scope is every listed new or converted test file plus the users of each new or changed fixture or helper they list; for fixtures/AUD-EXIT-002-position.ts (about 69 users) only the two callers of its new optional parameter, both already listed"
  - "D-88: going-live.md section 10 and the Operational notes line were corrected too (stale typed-confirmation and D-70 facts, the same 'delete data/' error); docs/ is in no audit-ledger slice, so no re-audit row applies"
  - "D-89: the sentinel-wallet test mutex's wait inside each user's time limit is registered as AUD-TESTI-037 (S4, capital none, candidate, Phase 29) with the gate's measurements, not fixed by the gate agent and not a stop"

patterns-established:
  - "On Windows, child_process.execSync runs through cmd.exe, which drops '^' from a git revision such as 225c871^; use '~1' in scripts that shell out to git"

requirements-completed: [CAP-17, CAP-01, CAP-02, CAP-04, CAP-06, CAP-09, CAP-10, CAP-14, CAP-16]

coverage:
  - id: D1
    description: "Every Wave B author record (54 findings, 4 pinned) validates and every Wave B entry is verified"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-B/<ID>.json --id <ID> (58 records: PROOF VALID); set-triage.ts --status verified x54"
        status: pass
      - kind: other
        ref: "check.ts --stage phase24 --through-wave B (RESULT PASS fail=0 pending=33)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Full railed suite and every gate step pass at the gate head (AC-11), committed as GATE-RESULT.json"
    verification:
      - kind: integration
        ref: "bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh B (GATE_FAIL=0, 2225/2225, run vpu-20261119T042513-11628-d59194)"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-10: the wave's 102 new and converted test files green three times out of three with identical results"
    verification:
      - kind: integration
        ref: "verify-prod-untouched ... vitest run <102 files> x3 (677/677 each; 0 differences)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Census floor equals the measured site count, zero unlocked src/ sites, two runs identical"
    verification:
      - kind: other
        ref: "scripts/check-signing-census.ts x2 (24 sites, floor 24, 0 problems, cmp identical); --check-floor-history 0 problems"
        status: pass
    human_judgment: false
  - id: D5
    description: "AC-35: STATE.md's interim deliberate-buy rule lifted on both validated proofs, naming the run command; the bot-OFF rule kept"
    verification:
      - kind: other
        ref: "grep 'npm start -- --deliberate-buy' and 'stays OFF' .planning/STATE.md; PROOF VALID for proofs/wave-B/AUD-BUY-001.json and proofs/wave-A/AUD-ANTIRUG-025.json"
        status: pass
    human_judgment: false
  - id: D6
    description: "Runbook going-live.md sections 7 and 10 match the code (db:init, db:upgrade, never delete data/; typed confirmation, D-70 refusal)"
    verification: []
    human_judgment: true
    rationale: "Operator-facing prose; read against the code by the agent, but whether it reads clearly to the operator is a human judgment"

duration: 106min
completed: 2026-11-19
status: complete
---

# Phase 24 Plan 15: Wave B Gate Summary

**All 54 Wave B author records and 4 pinned containment records validated (PROOF VALID) and every Wave B entry promoted to verified; one full gate run at W=B passed (299 files, 2225/2225, verdict pass); AC-10 repeat run 3/3 identical over 102 files; census floor ratcheted to 24; the interim deliberate-buy rule lifted under AC-35; the runbook's database and deliberate-buy steps corrected; one test-timing defect registered (AUD-TESTI-037, S4)**

## Performance

- **Duration:** 106 min
- **Started:** 2026-11-19T03:06:20Z
- **Completed:** 2026-11-19T04:52:21Z
- **Tasks:** 3 (plus the runbook fix the orchestrator assigned and one finding registration)
- **Files modified:** 62 (54 of them finding records whose status line changed)

## How D-61 and D-68 change this plan

The plan text (written before D-61) asks for an independent re-run of every Wave B proof. Under operator rulings D-61 (option 4) and D-68 (option 3), and 24-FIX-PROTOCOL.md section 10, which win over the older wording: each author's committed record is the one that counts; the gate validates every record and re-runs a proof only when its record is missing or invalid; exactly one full gate run; the AC-10 repeat run happens here, once. No record was missing or invalid, so **no proof was re-run**.

## Accomplishments

- **Record validation (section 10 step 3):** all 58 committed Wave B records print PROOF VALID: 54 finding records (the population's 50 wave-B IDs plus the additions AUD-DB-026, AUD-DB-006, AUD-BUY-020, AUD-ANTIRUG-027) and 4 pinned records (fe7f936, 502d7d5, 1e786ef, a57eb94). None missing, none invalid. No Wave B entry was closed without a fix commit (AC-13), none is unreproduced, and no record uses `Fix-code-in`. AUD-BUY-020's record (provedAt a6baa0e) validates after its test rework in 62b9a6e.
- **Promotion (step 4):** all 54 entries moved fixed -> verified through `set-triage.ts --status verified --proof <record>`, which re-validates each record (AUD-BUY-001 first, as the Task 1 tracer).
- **Containment review:** walking every non-merge `behavior(24-09..24-14)` commit for one that changes src/, scripts/ or dashboard/ with no whole-line `Fixes:` trailer finds exactly four, each with `Pinned-by:`, each diff read against its ruling (fe7f936 D-70; 502d7d5 D-50; 1e786ef and a57eb94 D-54); all match.
- **Assertion edits (step 4a):** check.ts names no converted assertion changed or removed after its proof (Waves A and B), so no `--assertion-edit` entry is needed. The edits the Wave B SUMMARYs name were read and judged equivalent (details in RERUN.md): AUD-BUY-020's counterparts (62b9a6e), the D-70 setup reworks (efb3cd6), D-81's deliberate upgrade before the restart (cb8c892), and 24-12's 16 re-recordings (225c871), which I compared field by field against their parent: sends, nonces, fee fields, gas limits and trades rows identical, except two sells' swap deadlines 1 s / 2 s earlier, one added `tx.settle.settled` op per exit scenario, and one stop-loss poll fewer in public-full-sell.
- **AC-10 (step 3a):** 102 files (unit 24, integration 5, realpath 73), three railed runs: 677/677 each, identical titles and statuses, 0 unhandled errors, nonLoopbackAllowed 0, telegramAllowed 0. No test is non-repeatable.
- **Gate (step 2, 4b):** one run, GATE_FAIL=0, verdict pass; GATE-RESULT.json committed unchanged.
- **Census (step 5):** 24 sites (locked 12, unlocked 12, all 12 unlocked in scripts/, AUD-SCRIPTS-002), floor 22 -> 24; two runs identical; floor history 0 problems.
- **Renders (step 6):** AUDIT-FINDINGS.md re-rendered (deterministic); OPERATOR-DECISIONS.md renders unchanged.
- **AC-35:** both records valid and both findings verified, so STATE.md's Operating Notes rule is replaced by a line naming the in-bot run command, the guards, the typed confirmation and the D-70 refusal, keeping "The bot stays OFF for all of v7.0".
- **Runbook:** going-live.md section 7 no longer says `rm -rf data/`; section 10 states the guard prompts, the typed `BUY <amount> <chain> <token>` line and the D-70 refusal as the code does.

## Task Commits

1. **Runbook fix (orchestrator note)** - `ff5c248` (docs)
2. **Census ratchet (Task 3 step 5, before the gate so the gate runs on it)** - `2f83f9c` (chore)
3. **Task 1: AUD-BUY-001 record validation and promotion** - `e95825d` (docs)
4. **Task 2: Wave B validation, promotion, RERUN.md, AC-35 STATE update** - `94e7de2` (docs)
5. **Task 3: Wave B gate (GATE-RESULT.json, renders)** - `d10778b` (docs)
6. **AUD-TESTI-037 registration** - `755a7a5` (docs)
7. **RERUN.md timing note corrected** - `49f8a57` (docs)

**Plan metadata:** this SUMMARY's commit, then `docs(24-15): record plan progress and decisions in STATE and ROADMAP`.

## Gate run (for the orchestrator's check)

- **Command:** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh B C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/5878b06e-31f5-47cf-a89e-af8247712e77/scratchpad/gate-24-15`, at 94e7de2 (after the last code-touching commit 2f83f9c and the promotions), in the foreground-safe pattern. W=B (D-83).
- **Outdir:** `C:\Users\jackc\AppData\Local\Temp\claude\6e5f7d5f059d8da4\5878b06e-31f5-47cf-a89e-af8247712e77\scratchpad\gate-24-15` (GATE-RESULT.json there, identical to the committed `proofs/wave-B/GATE-RESULT.json`).
- **Result:** `GATE_FAIL=0`, verdict pass. 299 files (unit 128, integration 36, realpath 135), 2225/2225 tests (unit 1219, integration 282, realpath 724), 0 failed, 0 skipped, 0 unhandled errors (the 8 "unhandled" matches in the log are passing test titles), wall 359 s. verify-prod-untouched verdict untouched, manifest equal, ledger ok, run `vpu-20261119T042513-11628-d59194`, nonLoopbackAllowed 0, telegramAllowed 0. Report sha256 `67305395d7a4717c20bf1583037af488fa918af58a36c9a9bc0e16a81a5c0f30`, ledger summary sha256 `cb825c096de1628388aa7952519596649822ebfeee527922d87742e72ddf34ce`.
- **Every step exit 0:** tsc x3, full railed suite, check-recordings-compared, both mock gates, census, red-proof-conversions --check-manifest, check-commit-taxonomy, check.ts --stage triage (PASS, fail 0, pending 0), check.ts --stage phase24 --through-wave B (PASS, fail 0, pending 33, all wave C), src/scripts/dashboard clean.
- **After the gate:** only `.planning/` docs commits (d10778b, 755a7a5, 49f8a57, this SUMMARY, STATE/ROADMAP). check.ts --stage partial, consolidation, triage and phase24 --through-wave B all PASS after the AUD-TESTI-037 registration (fail 0; phase24 pending 33).

## AC-10 results (per file: tests, status in runs 1/2/3)

All 102 files passed in all three runs (full per-file list in `proofs/wave-B/RERUN.md`). Run 1: vpu-20261119T034228-12596-cf27ed, 171.6 s; run 2: vpu-20261119T034522-20116-b86094, 160.1 s; run 3: vpu-20261119T034804-16968-d5eedd, 165.1 s; each verdict untouched, manifest equal, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0. 677 titles, 0 status differences. No non-repeatable test.

Timing diagnosed (no failure): the three users of the sentinel-wallet test mutex (integration dbUpgrade, AUD-BUY-001, AUD-SCRIPTS-004's launcher cases) spend most of their long durations waiting for each other. In the gate run they overlapped for about 231 s while their 14 mutex-holding tests sum to about 520 s. dbUpgrade's 'mainnet' case took 152.0 s of its 240 s limit, which includes the wait, so it is registered as AUD-TESTI-037. AUD-BUY-018 took 34 to 37 s against its own 60 s limit under parallel load (12.8 s alone, by its author).

## Files Created/Modified

- `.planning/phases/24-capital-safety-fixes/proofs/wave-B/RERUN.md` - identity line, one line per Wave B entry and pinned record, containment review, assertion-edit review, AC-10 results
- `.planning/phases/24-capital-safety-fixes/proofs/wave-B/GATE-RESULT.json` - the gate's own record, unchanged
- `.planning/audit/findings/*.json` - 54 Wave B entries fixed -> verified; `AUD-TESTI-037.json` new
- `.planning/audit/sweep/contrib-PHASE24.json` - AC-34 sweep row for AUD-TESTI-037
- `.planning/audit/AUDIT-FINDINGS.md` - re-rendered
- `scripts/signing-census-exceptions.json` - floor 22 -> 24 (data file; no script code)
- `.planning/STATE.md` - AC-35 Operating Notes line; Blockers lines for AUD-ANTIRUG-025/AUD-BUY-001, ESC-PRE-04 and D-70 marked verified at this gate; Bot start note
- `docs/operations/going-live.md` - section 7 database steps, Operational notes line, section 10 deliberate-buy steps

## STATE.md lines changed by this plan's work (preserved, not dropped)

- Operating Notes "No deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025": replaced (AC-35), because both findings are now verified on validated records; the new line names `npm start -- --deliberate-buy --chain <chain> --token <0x…> --amount <eth>`, the guards and `OVERRIDE <guard>`, the typed `BUY <amount> <chain> <token>`, the D-70 refusal, and keeps "The bot stays OFF for all of v7.0". The old ESC-BUY-01 "start the main bot right after any manual buy" rule (still on card OD-26) is named as lifted with it; the card file itself is not edited (not in this plan's files).
- Operating Notes "Bot start": "still blocked by the deliberate-buy rule above until 24-15" -> "lifted at the Wave B gate (24-15, AC-35), and the bot stays OFF for v7.0".
- Blockers "AUD-ANTIRUG-025": its last sentence (verification and the AC-35 update are 24-15's) now says verified at this gate.
- Blockers "ESC-PRE-04": "promotion to verified is the Wave B gate's (24-15)" -> verified at this gate.
- Blockers "D-70": "Verification at the Wave B gate (24-15)" -> pinned-fe7f936 re-validated at this gate.

## Decisions Made

- **D-83 (gate wave):** W=B. The orchestrator's note says W=A unless the plan or section 10 says B; Task 3's action and its verify name wave B (`g.wave==='B'`), and section 10 step 2 runs `check.ts --through-wave <W>` at the wave being closed, which also checks the earlier waves' GATE-RESULT records.
- **D-84 (Wave B population):** 54 entries, not the plan's 53. AUD-ANTIRUG-027 joined Wave B by operator ruling D-66 after the plan was written, and `phase24-population.json` lists it among the wave-B additions. Validated and promoted like the rest; RERUN.md names all 54.
- **D-85 (STATE wording):** the plan's sentence says the two findings are "independently re-proven". Under D-61 they are proven by their authors' records and validated by independent gates, so STATE.md says exactly that (records truthfully).
- **D-86 (census floor value):** floor = 24, the measured total of transaction-signing sites, because the exceptions file defines floor as "the minimum number of transaction-signing sites in src/ and scripts/" and the plan's verify compares floor to that total; AC-64's literal "locked-site count" (12) would contradict both. Both added sites are accounted for: 24-11 measured 23 while AC-63 set floor 22, and 24-12 added the locked `txSettle.ts sendReplacement`.
- **D-87 (AC-10 scope):** every test file the Wave B SUMMARYs list, plus the users of each new or changed fixture or helper they list (second-launch users, as the orchestrator named; strategyChain users). For `fixtures/AUD-EXIT-002-position.ts` (about 69 users) the 24-12 change is an optional `cursorAtLeast` parameter whose default keeps the old behavior, so only its two callers (ordering/boot, AUD-EXIT-017) exercise new code, and both are listed. Its other users ran in the gate's full suite. 24-09..24-11 ran AC-10 at their own ends, but code changed since, so their files are included.
- **D-88 (runbook scope):** besides section 7, I corrected the Operational notes line ("Delete the directory to start fresh; otherwise migrations run additively", the same error) and section 10. Section 10 left out the guard prompts and the typed confirmation, and described the D-70 refusal as "a trades row" where the code refuses an open (`pending`) buy row or an unresolved intent, with a closed token buyable again. Both were checked against `src/bot.ts` and `scripts/db-init.ts`. docs/ is in no audit-ledger slice (ROOT covers only root-level files; 24-13 and 24-14 edited this file with no row), so the register check asks for no re-audit row, and check.ts passes.
- **D-89 (AUD-TESTI-037):** registered with my own grade (S4, capital none, status candidate, owner Phase 29: it sits on no Phase 24 card) under the standing instruction, without a stop. It is a test-only false-failure risk with no money effect; the gate agent fixes no code.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug, docs] going-live.md section 10 and Operational notes stated outdated facts**
- **Found during:** the orchestrator-assigned section 7 fix
- **Issue:** section 10 omitted the guard prompts and the typed confirmation, and described the D-70 refusal wrongly; the Operational notes line repeated section 7's "delete data/" error
- **Fix:** rewrote those lines to match `src/bot.ts` (the deliberate startup step) and `scripts/db-init.ts`
- **Files modified:** docs/operations/going-live.md
- **Verification:** read against the code; no test reads the file's content (grep)
- **Committed in:** ff5c248

**2. [Rule 2 - Missing record] A test-timing defect found by the gate had no register entry**
- **Found during:** checking the AC-10 and gate timings against each test's limit
- **Issue:** the sentinel-wallet test mutex's wait counts inside each user's own time limit (dbUpgrade 152 s of 240 s)
- **Fix:** registered AUD-TESTI-037 with evidence, a sweep row and a re-render; no code change
- **Files modified:** .planning/audit/findings/AUD-TESTI-037.json, .planning/audit/sweep/contrib-PHASE24.json, .planning/audit/AUDIT-FINDINGS.md
- **Verification:** check.ts partial, consolidation, triage and phase24 through B PASS
- **Committed in:** 755a7a5

**3. [Rule 1 - Bug, my own record] RERUN.md first named the wrong cause for the slow launcher test**
- **Found during:** diagnosing the timings after the gate
- **Issue:** 94e7de2's RERUN.md said `no-buy-guards` used about 126 s of its 150 s boot window, on a cold boot; the child is spawned only after the mutex is held, so the time was mostly mutex wait
- **Fix:** corrected the paragraph and pointed to AUD-TESTI-037
- **Files modified:** .planning/phases/24-capital-safety-fixes/proofs/wave-B/RERUN.md
- **Committed in:** 49f8a57

**4. [Plan text vs ruling] No proof re-runs; validation instead**
- The plan's Tasks 1-2 say "re-run"; D-61 and D-68 replace that with validation (re-run only a missing or invalid record). The commit names say "record validation", not "independent re-run".

---

**Total deviations:** 3 auto-fixed (2 Rule 1, 1 Rule 2) plus the ruling-driven change. **Impact on plan:** no code changed; all records and docs now state what is true.

## Severity changes and new registrations

- New: **AUD-TESTI-037** (S4, capital none, candidate, Phase 29), graded by this agent under the operator's standing instruction of 2026-11-11 ("All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading"). No severity of an existing finding was changed.

## Issues Encountered

- `check.ts` runs take about 2.5 minutes and each record validation about 30 s; both were run with the background-log pattern and waited on until their logs showed completion. The gate ran the same way, and nothing was reported before its log showed DONE.
- My first comparison of 24-12's re-recordings read every file against itself: on Windows, `execSync` runs through cmd.exe, which drops the `^` in `225c871^`. I caught it because the result contradicted 24-12's own classification, and re-ran it with `225c871~1`.
- The first AUD-TESTI-037 draft used multi-range code refs (`path:34-35,87-90@sha`); check.ts requires one range per ref. I split them and all four stages pass.
- Limits relied on from the plan notes: none of AUD-BUY-016, AUD-ANTIRUG-025 or AUD-TX-028 (all three fixed in Waves A and B).

## Operator items carried (not resolved here)

- Confirm the BSC/Base/Arbitrum gas ceilings and the tip floor/step defaults before enabling those chains (24-12; STATE Operating Notes).
- Add `TELEGRAM_ALLOW_MODE` to the real `.env` before the bot's next start (24-11; STATE Operating Notes).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Wave B is closed: every Wave B entry is verified, `proofs/wave-B/GATE-RESULT.json` is committed (wave B, pass), and `check.ts --stage phase24 --through-wave B` passes with pending 33, all wave C. From here the orchestrator's through-wave value is B. Wave C (24-16..24-19) may start.
- For the Wave C gate (24-20): AUD-TESTI-037. If a dbUpgrade, AUD-BUY-001 or AUD-SCRIPTS-004 launcher case times out, check it against the mutex first; a new Wave C test that takes the sentinel-wallet mutex adds to that wait.

## Self-Check: PASSED

- FOUND: proofs/wave-B/RERUN.md, proofs/wave-B/GATE-RESULT.json, findings/AUD-TESTI-037.json, scripts/signing-census-exceptions.json, docs/operations/going-live.md, AUDIT-FINDINGS.md
- FOUND commits: ff5c248, 2f83f9c, e95825d, 94e7de2, d10778b, 755a7a5, 49f8a57 (all ancestors of HEAD; none pushed)
- Acceptance re-checked: RERUN.md names all 53 plan IDs (and AUD-ANTIRUG-027) with the identity line first; all 4 pinned records validate; check.ts --through-wave B PASS; STATE.md carries `npm start -- --deliberate-buy` and "stays OFF"; GATE-RESULT.json wave B, verdict pass, 40-hex head, both sha256 fields, both rail counters 0; census floor equals the measured 24, two runs identical; `git status --porcelain src scripts dashboard` empty.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-19*
