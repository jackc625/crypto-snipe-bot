---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 26
subsystem: infra
tags: [phase-close, wave-gate, node26, fork-suite, hardhat, preflight, audit-register, render, state]
requires:
  - phase: 25-25
    provides: "npm ci without the legacy-peer setting; OD-13 ruled Node 26 (26.15.0)"
  - phase: 25-24
    provides: "Node 26.15.0 runtime, scripts/lib/nodeFloor.ts, db-upgrade floor tests"
  - phase: 25-22
    provides: "better-sqlite3 13 (order check AC-53)"
  - phase: 25-23
    provides: "deps at latest, audit 0, one ethers (AC-43/44/46)"
provides:
  - "W4 gate GATE_FAIL=0 on Node v26.15.0 (2656/2656, recordings 158/158, census 17/floor 17) with three true AC-53 order checks: gate/W4-GATE-RESULT.json"
  - "AUD-ROOT-001 and AUD-ROOT-007 recorded fixed (phase 25)"
  - "the live fork suite passing on Node 26 for the first time since Phase 24's sell-path changes (run 4: 65 passed, 1 labelled Phase 28 skip, 0 failed, verdict untouched) and the no-trade preflight on the real .env (7/7, verdict untouched): 25-OPERATOR-RUNS.json"
  - "seven test-only fork-file catch-ups with Phase 24 behavior (round 1: five commits, round 2: two commits)"
  - "re-rendered register views (Phase 25 closures, OD-13, OD-70, OD-76, AUD-ANTIRUG-045/046)"
  - "STATE closing notes for Phase 25"
affects: [phase-26, phase-28, phase-29, phase-30, verify-work-25, code-review-25]
actuals:
  tokens: 51000
  tasks: 3
  commits: 16
plan_head_before: 6b8a7b9eda0a72742ca981ef19cad5f065bf9027
plan_head_after: cce2265980386adc7ed36d6030c53a2e61d06fe1
tech-stack:
  added: []
  patterns:
    - "Operator fork run logs the full redacted output to a file in the backups folder (the run is silent for about 15 min) and unsets the URL variable at the end"
    - "A fork failure is diagnosed read-only with file:line evidence into the phase dir before any fix; the operator picks the fix"
key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-OPERATOR-RUNS.json
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/gate/W4-GATE-RESULT.json
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-FORK-DIAGNOSIS-1.md
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-FORK-DIAGNOSIS.md
    - test/integration/fixtures/dbUpgradeOldNodeChild.ts
  modified:
    - .planning/audit/findings/AUD-ROOT-001.json
    - .planning/audit/findings/AUD-ROOT-007.json
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/audit/OPERATOR-DECISIONS.md
    - .planning/STATE.md
    - knip.json
    - test/integration/dbUpgradeNodeFloor.test.ts
    - test/fork/antiRugDetector.fork.test.ts
    - test/fork/realLaunchReplay.fork.test.ts
    - test/fork/captureRehearsal.fork.test.ts
    - test/fork/deliberateBuyReplay.fork.test.ts
    - test/fork/exitStatePersistence.fork.test.ts
    - test/fork/honeypotDeploy.eth.fork.test.ts
    - test/fork/snipeLifecycle.test.ts
key-decisions:
  - "Node 26.15.0 substituted for the plan's 26.14.0 in every command and record (operator ruling 2026-12-10, D-10); 26.14.0 is not installed"
  - "Every fork failure across runs 1-3 was Phase 24 drift or fork-node order dependence, fixed test-only after a read-only diagnosis and the operator's choice; no src/ change, no assertion weakened"
  - "knip.json's src/main.ts entry was NOT removed: it is listed once, the hint is redundancy with the start script, and 25-20 kept it on purpose (decision for the orchestrator)"
  - "Preflight's plain PASS db-schema line means no schema upgrade is pending (a pending upgrade prints NOTE instead, scripts/preflight.ts:124-128); recorded as such, contrary to the hand-off's parenthetical"
patterns-established:
  - "A behavior: commit that changes what a fork file asserts must update that fork file in the same commit, or the phase must run the fork suite after it (the Phase 24 process gap)"
requirements-completed: [CLEAN-01, CLEAN-02, CLEAN-03, CLEAN-04, CLEAN-05, HYG-01, HYG-02, HH-01, DEPS-01, DEPS-02, DEPS-03, DEPS-04, DEPS-06]
coverage:
  - id: D1
    description: "Final gate W4 on Node v26.15.0: GATE_FAIL=0, 2656/2656, recordings compared 158/158, census 17 (floor 17), taxonomy 0, knip, check:cycles, format:check; three AC-53 order checks true; phase-end npm ci / audit 0 / one ethers / outdated clean (AC-07, AC-10, AC-12, AC-40 local, AC-43, AC-44, AC-46, AC-47 local, AC-50, AC-51, AC-52, AC-53)"
    requirement: DEPS-06
    verification:
      - kind: other
        ref: "Task 1 <automated> (v26.15.0 substituted) -> exit 0; gate/W4-GATE-RESULT.json gate_fail 0, node v26.15.0, order_checks 3/3 true"
        status: pass
    human_judgment: false
  - id: D2
    description: "AUD-ROOT-001 and AUD-ROOT-007 fixed (phase 25); check.ts --stage triage and --stage phase24 --through-wave D pass (AC-54)"
    requirement: HYG-02
    verification:
      - kind: other
        ref: "check.ts --stage triage RESULT PASS; --stage phase24 --through-wave D RESULT PASS (Task 1 verify)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Live fork suite on Node 26 from contracts/ (Hardhat 2.26 spawned from the package, artifacts from contracts/artifacts): 19/19 files, 65 passed, 1 labelled skip, 0 failed, 54 node-talking tests executed, verdict untouched (AC-28, AC-29, AC-37)"
    requirement: HH-01
    verification:
      - kind: manual_procedural
        ref: "operator fork run 4, vpu-20261210T054232-1676-9a4b82, log C:/Users/jackc/crypto-snipe-bot-backups/fork-run-25-26-full-4.log; Task 2 <automated> on 25-OPERATOR-RUNS.json -> exit 0"
        status: pass
    human_judgment: false
  - id: D4
    description: "No-trade preflight on the real .env on Node 26: GLOBAL 1/0, ETH 6/0, verdict untouched (AC-40 local run)"
    requirement: DEPS-06
    verification:
      - kind: manual_procedural
        ref: "operator preflight, vpu-20261210T060655-2700-57b1a4; Task 2 <automated> -> exit 0"
        status: pass
    human_judgment: false
  - id: D5
    description: "Phase-wide checks: no Phase 25 commit touched test/realpath/recordings (AC-55/AC-50), exactly one fmt and one behavior(25-..) commit, the 10 Ignition files equal the 2026-12-08-2 manifest (AC-57), no Node 22.16 / ABI 127 reference (AC-41); register views re-rendered (OD-13, OD-76); STATE closing notes"
    requirement: CLEAN-05
    verification:
      - kind: other
        ref: "Task 3 <automated> (v26.15.0 substituted) -> exit 0; AC-41 git grep over src scripts package.json .github -> no match; render twice -> cmp identical"
        status: pass
    human_judgment: false
  - id: D6
    description: "CI halves of AC-40 (full suite on Node 26 in Linux CI) and AC-47 (npm ci in Linux CI)"
    requirement: DEPS-03
    verification: []
    human_judgment: true
    rationale: "Observable only after the phase push (single push on ship); locally both pass on Windows / Node 26.15.0"
duration: about 3h 50m wall clock (mostly four operator fork runs, two read-only diagnoses and a pause/resume)
completed: 2026-12-10
status: complete
---

# Phase 25 Plan 26: Phase 25 close on Node 26 Summary

**The W4 gate passed on Node v26.15.0 (2656/2656, recordings 158/158, census 17/floor 17, three true order checks), and so did the operator's live fork suite (run 4: 65 passed, 1 labelled Phase 28 skip, 0 failed, verdict untouched) and the no-trade preflight on the real .env (7/7, untouched). Getting the fork suite green took three rounds of read-only diagnosis and seven test-only catch-ups with Phase 24 behavior; src/ was never changed. The phase-wide checks AC-41/50/55/57 hold, the register views show the Phase 25 closures and OD-13/OD-70/OD-76, and STATE carries the closing notes.**

## Performance

- **Duration:** about 3h 50m wall clock. Most of it was the four operator fork runs (about 15 min each), two read-only diagnoses and a pause/resume.
- **Started:** 2026-12-10T02:25Z (approx., after 25-25; first commit d1cf551d at 02:38Z)
- **Completed:** 2026-12-10T06:15Z
- **Tasks:** 3 of 3
- **Files modified:** 24 in the plan range (6b8a7b9e..cce22659), plus this SUMMARY

## Accomplishments

- **Task 1 (tracer):** AUD-ROOT-001 and AUD-ROOT-007 recorded fixed (d1cf551d). Phase-end install checks on v26.15.0: npm ci exit 0, `npm audit --omit=dev` 0, one ethers 6.17.0, `npm outdated --omit=dev` empty. W4 gate GATE_FAIL=0 on its second run (the first run failed one test, fixed in 36da6799, deviation 2): 475 files, 2656/2656, recordings compared 158/158, taxonomy 0, census 17 sites (locked 15, unlocked 2), floor 17. All three AC-53 order checks are true. The record with `order_checks` and `census_note` is c6d22aca.
- **Task 2 (operator):** 25-OPERATOR-RUNS.json (0a6d8aa3). It holds counts, verdicts, run IDs, Node version and log path, plus the fork history for runs 1-4 with their diagnoses and fix commits. There is no URL and no setting value in it.
  - Fork run 4: 19/19 files, 65 passed, 1 skipped, 0 failed, 54 node-talking tests executed, verdict untouched (vpu-20261210T054232-1676-9a4b82).
  - Ledger: nonLoopbackAllowed 0, telegramAllowed 0, unparseableLines 0.
  - The skip is the known Phase 28 one (honeypotChecker V3 fixture unpinned, AUD-TESTI-021).
  - data-access-blocked 1 and db-tripwire 1 are the rails self-test's deliberate denials on temp folders (forkRails.fork.test.ts:97, :103).
  - Preflight: GLOBAL 1/0, ETH 6/0, "Preflight passed: 7 checks across 2 chains", verdict untouched (vpu-20261210T060655-2700-57b1a4).
- **First fork exercise of two Phase 24 designs:** captureRehearsal passed, so the D-36 depth-3 final teardown (`exit.full.final-teardown`, AUD-EXIT-020) ran on a fork for the first time. Run 3 had already shown the full sell half (stop-loss trigger, ExitWorker, passthrough sell, receipt decode, pending close) working on a fork at HEAD.
- **Task 3:** phase-wide checks (below), register re-render (97049464), STATE closing notes (cce22659).

### Phase-wide checks (Task 3)

| Check | Command / method | Result |
|---|---|---|
| AC-55 / AC-50: no recording change in the phase | B = 939d5ddb (parent of 6cb4be82, the 25-01 .gitattributes commit, the first `Fixes: AUD-OD21-001`); `git log B..HEAD -- test/realpath/recordings` | empty: PASS (D-06: none even for CLEAN-05) |
| exactly one fmt commit | subjects in B..HEAD (158 commits) | 1 (`fmt: apply Prettier to root code and dashboard/src`, 20a90da8): PASS |
| exactly one behavior(25-..) commit | same | 1 (`behavior(25-19)` 46011787, OD-76): PASS |
| AC-57: Ignition record | sha256 of the 10 `contracts/ignition/deployments` files vs backup 2026-12-08-2 MANIFEST.json | 10 entries, 0 mismatches: PASS |
| AC-57: data/, .env*, Ignition in git history | `git log B..HEAD -- data '.env*' contracts/ignition ignition` | only 67607944 (the R100 Ignition move, hash-verified above) and 144c019d (25-11's planned `.env.example` key sync, the committed template; no real value, P11). The real `.env` and `data/` are untracked; the orchestrator's hash checks and both runs' `untouched` verdicts cover them |
| AC-41: no Node 22.16 / ABI 127 reference | `git grep -E '22\.16\|ABI[ _-]?127\|NODE_MODULE_VERSION…127…'` over src, scripts, package.json, .github | no match: PASS |
| Register views current | `render.ts` (default output), then a second render into a temp folder and `cmp` | byte-identical; OD-13 1, OD-76 1, OD-70 2 matches in OPERATOR-DECISIONS.md: PASS |
| STATE closing notes | grep the two verbatim phrases | both present: PASS |
| Task 3 `<automated>` as written (v26.15.0) | | TASK3_VERIFY_EXIT=0 |

## Task Commits

1. **Task 1 (tracer): last closures, order checks, final gate on Node 26:**
   - `d1cf551d` (docs): W4 findings fixed
   - `36da6799` (fix): db-upgrade floor test runs the script
   - `c6d22aca` (docs): final gate passed on Node 26
2. **Task 2 (operator fork run + preflight):**
   - Fork-test fixes, round 1: `ad1cfefe`, `384e7944`, `b36378f1`, `5a825974`, `d73ca5c0`
   - Fork-test fixes, round 2: `3f3391dc`, `2c107622`
   - Record: `0a6d8aa3` (docs)
   - Orchestrator commits in the range: `5a259727` (pause), `bda555f6` (resume), `14e1d167` (registers AUD-ANTIRUG-045/046)
3. **Task 3: phase-wide checks, register views, closing STATE notes:**
   - `97049464` (docs): re-render
   - `cce22659` (docs): closing notes

**Plan metadata:** the docs commits that follow this SUMMARY (the SUMMARY itself, then STATE/ROADMAP/REQUIREMENTS)

## Files Created/Modified

- `.planning/phases/25-.../gate/W4-GATE-RESULT.json`: final gate record on Node 26 (order checks, census note, W4 install checks)
- `.planning/phases/25-.../25-OPERATOR-RUNS.json`: operator fork run and preflight record, plus fork history
- `.planning/phases/25-.../25-26-FORK-DIAGNOSIS-1.md`, `25-26-FORK-DIAGNOSIS.md`: the read-only diagnoses of runs 2 and 3
- `.planning/audit/findings/AUD-ROOT-001.json`, `AUD-ROOT-007.json`: fixed (phase 25)
- `.planning/audit/AUDIT-FINDINGS.md`, `OPERATOR-DECISIONS.md`: re-rendered
- `.planning/STATE.md`: closing notes and blocker updates
- `test/integration/dbUpgradeNodeFloor.test.ts`, `test/integration/fixtures/dbUpgradeOldNodeChild.ts`, `knip.json`: gate fix (deviation 2)
- `test/fork/*`: seven fork files caught up with Phase 24 (deviations 3 and 4)

## Decisions Made

- **knip hint: no change made (decision for the orchestrator).** See Issues Encountered.
- **db-schema in the preflight record.** It is recorded as a plain PASS with no pending upgrade. When an upgrade or legacy import is pending, the preflight prints a `NOTE db-schema: …` line instead of PASS (scripts/preflight.ts:124-128; src/preflight.ts:959-971). The pasted output shows `PASS db-schema`. This matches STATE's record of the live db:upgrade to schema 18 (2026-12-08 18:13Z) and `CURRENT_SCHEMA_VERSION = 18` (src/utils/dbSchema.ts:14). The STATE note was kept as instructed (see Issues Encountered).

## Deviations from Plan

### Operator ruling

**1. Node 26.15.0 in place of 26.14.0 (operator ruling 2026-12-10, D-10)**
- 26.14.0 is not installed. Every command used `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"`, and the gate took `/c/Users/jackc/AppData/Local/nvm/v26.15.0` as its third argument. The verifies' `v26\.14\.0` checks were run as `v26\.15\.0`, and W4-GATE-RESULT.json `node` is v26.15.0. `nvm use` was never run.

### Auto-fixed Issues

**2. [Rule 1 - Test conflict] W4 gate's first run failed the standing source-text gate**
- **Found during:** Task 1, first W4 gate run (2655/2656)
- **Issue:** test/unit/sourceTextGate.test.ts (CHAR-06) flagged test/integration/dbUpgradeNodeFloor.test.ts:78, added by 25-24 (5f9d852d), which read scripts/db-upgrade.ts's source to check its syntax tree. 25-24 ran only its own three files (D-02), so the gate was the first run that had both files together.
- **Fix:** the "refuses an older Node" case now runs the script, like the accepts case. It uses spawnRailedChild with a temp repo and home, and a new child fixture dbUpgradeOldNodeChild.ts that reports Node 24.21.0 through process.versions.node. It asserts:
  - exit 1 and the exact DB_UPGRADE_BAD_RUNTIME refusal;
  - no --backup-root refusal;
  - the modules loaded by then are only the script, the env loader and the floor helper.

  knip.json lists the fixture as an entry (not an ignore).
- **Files modified:** test/integration/dbUpgradeNodeFloor.test.ts, test/integration/fixtures/dbUpgradeOldNodeChild.ts, knip.json
- **Verification:** the three affected files 14/14 under verify-prod-untouched; the gate re-run GATE_FAIL=0 (2656/2656)
- **Committed in:** 36da6799

**3. [Rule 1 - Stale tests, operator "Fix now, then re-run"] Fork round 1: Phase 24 drift and order dependence (25-26-FORK-DIAGNOSIS-1.md)**
- **Found during:** Task 2, fork runs 1 (16 failed) and 2 (15 failed / 50 passed / 1 skipped)
- **Issue and fix, per commit. Each fix catches a fork file up with a Phase 24 commit that changed the behavior and updated only the unit/realpath pins:**
  - `ad1cfefe` antiRugDetector: the fork db mock gains the breaker functions that 67a5b066 (24-19) added to the unit and integration mocks only (7 tests failed in afterEach).
  - `384e7944` deliberateBuyReplay, realLaunchReplay, captureRehearsal, exitStatePersistence: the eth chain now comes from the registry, carrying the gas ceilings and tip floor/step of 5eb04cf4 and 9ba6384e (24-12). The next block's base fee is pinned after each hardhat_reset, as production-sell-replay does. Before this, the buy threw "ETH_MAX_GAS_PRICE_GWEI is not configured" and never landed.
  - `b36378f1` exitStatePersistence: completed tiers are asserted in partial_tiers_completed_targets (d56adbba, 24-17), and the targets column is compared across the restart.
  - `5a825974` honeypotDeploy: re-pins the shared fork node to the Ignition deploy block. Other files reset the shared node to 2023 blocks, and 25-06's single invocation exposed that.
  - `d73ca5c0` snipeLifecycle: sets its own starting balance and bounds the spend from it. The hard-coded 10000 ETH assumption broke depending on which file ran before.
- **Verification:** fork run 3: 2 failed / 63 passed
- **Committed in:** the five commits above

**4. [Rule 1 - Stale tests, operator "fix both now, then re-run"] Fork round 2: two Phase 24 behavior changes (25-26-FORK-DIAGNOSIS.md)**
- **Found during:** Task 2, fork run 3
- **Issue:**
  - captureRehearsal expected exit_state deleted right after the sell. Since cf83cbb6 (24-05, AUD-EXIT-020, OD-42, D-36; refined in b2ae8ab2, 24-27, AUD-EXIT-043), the row is kept until the sell is final at the confirmation depth.
  - exitStatePersistence Test 1 seeded a row with no stored probe. Since a7623c1b (24-17, AUD-EXIT-015, OD-36, D-30), resume re-baselines such a row as pre-schema-13.
- **Fix:** test-only, stricter; listed per file under "Changed fork assertions".
- **Verification:** fork run 4: 65 passed / 1 skipped / 0 failed
- **Committed in:** 3f3391dc, 2c107622

**5. [Rule 2 - Hygiene] captureRehearsal's afterAll stops interval mining**
- Part of 3f3391dc. The test now keeps interval mining running through its depth wait. afterAll stops mining best-effort, so a failed assertion cannot leave the shared Hardhat node mining into the next fork file.

**6. Operator fork line changed from the plan's Task 2 text**
- The plan piped the run through `| tail -n 40`. That printed nothing for about 11-15 min, and the operator thought it had hung.
- The line now logs the full redacted output to a file in the backups folder (`fork-run-25-26-full-N.log`), with a warning up front that it is silent.
- It ends with `unset ETH_FORK_RPC_URL`, so the URL does not stay in the shell.
- It is otherwise the same: `read -rs` prompt, `verify-prod-untouched.ts --redact-fork-url -- npm run test:fork`. Run 4's log contains no URL (pattern check, 0 matches).

**7. knip tidy from the hand-off: NOT done (premise false)**
- The hand-off asked to remove a duplicate `src/main.ts` from knip.json's entry list and commit `chore(25-26): knip.json lists src/main.ts once`.
- knip.json lists `src/main.ts` once (line 4). knip's hint "Remove redundant pattern from knip.json → entry" means the entry is redundant with package.json's `"start": "ts-node src/main.ts"` (line 12), which knip already reads.
- 25-20 kept it on purpose. Its SUMMARY, line 59: "keeping it declares the production entry independent of the npm start script that 25-24 changes".
- `npm run knip` exits 0 with that hint. No commit was made. See Issues Encountered for the choice.

---

**Total deviations:** 1 operator ruling, 4 auto-fixed or operator-chosen test fixes (1 gate conflict, 2 fork rounds, 1 hygiene), 1 procedure change, 1 hand-off item not done.
**Impact on plan:** no src/ change, no recording change, no Ignition or bytecode change, no money-path trace change. Every fork fix is test-only and keeps or tightens the old assertion's intent.

### Changed fork assertions (for the phase code review)

**test/fork/captureRehearsal.fork.test.ts (3f3391dc), genuine-close branch:**
- Removed the immediate assertion "exit_state DELETED by teardownGenuineClose" right after the sell row. It is re-asserted at the confirmation depth (below).
- Added stage 1, at once:
  - the buy row `status` is `'sold'`;
  - anti-rug unregistered (kept, moved before the exit_state checks);
  - exit_state present (`toBeTruthy`) with `exit_status` null;
  - exactly one `exit.full.close-pending` op for the trade, with `fields.watched === true`.
- Added stage 2, after `waitForFinalTeardown(buyId, 60000)` (bounded, under the re-check's 108 s give-up; production blockTimeMs and depth unchanged):
  - `exit.full.final-teardown` seen and the row gone (`tornDown === true`);
  - exit_state deleted (the original message, now at depth);
  - `balanceOf` still 0;
  - no `exit.full.held-at-depth` op.
- `evm_setIntervalMining [0]` moved from right after the sell to after both branches; afterAll also stops it.

**test/fork/exitStatePersistence.fork.test.ts (2c107622), Test 1:**
- `preState` gains `probeAmountRaw: probeAmountFor(originalTokenAmount)` and `tokenDecimals: 18`, as startExitMonitor builds it.
- Added:
  - `pre.probe_amount_raw` is not null;
  - post equals pre for `probe_amount_raw` and `token_decimals`;
  - `reloaded.probeAmountRaw === preState.probeAmountRaw`.
- Every existing pre/post equality (HWM, trailing, tiers, targets, samples, entry, original amount) is unchanged.

**Register record:** none is needed. PROTOCOL.md's `assertion_edits` record (section 7 and section 9 "Assertion edits") applies only to converted `fixedBug` claims in realpath triage tests whose proof record validated. These are fork files, and no realpath `fixedBug` claim was touched. `check.ts --stage phase24 --through-wave D` passes.

## Issues Encountered

- **Process gap, from both diagnoses:**
  - Phase 24 commits that changed behavior updated the unit and realpath pins but not the fork files that asserted the old behavior: 67a5b066 (24-19 breaker db functions), 5eb04cf4 and 9ba6384e (24-12 gas ceilings and tip floor), d56adbba (24-17 tier targets), cf83cbb6 / b2ae8ab2 (24-05 / 24-27 deferred exit_state delete) and a7623c1b (24-17 legacy rebaseline).
  - No fork run of the handler-driven files happened after them. The last full fork run was 2026-11-15.
  - From 2026-11-17, the gas-ceiling drift kept every buy from landing, which hid the sell-half drift until run 3.
  - 25-06's single-invocation `test:fork` (one shared Hardhat node) also exposed the latent order dependence (fork block and account #0 balance).
- **New findings registered by the orchestrator (14e1d167):** AUD-ANTIRUG-045 and AUD-ANTIRUG-046 (S2, candidate, owner Phase 29), from diagnosis 2's side observation, verified in 25-26-ANTIRUG-STARTBLOCK0-VERIFICATION.md.
  - 045: on a chain's first anti-rug start without a WebSocket URL, the HTTP poller seeds its block from the dry-run stamp's `last_seen_block` 0, so a position registered before the first head read is scanned from block 1.
  - 046: after a restart with open positions on such a chain, the catch-up reads the whole downtime in one tick with no ceiling.
  - Both predate Phase 24/25. STATE now points at them in place of the earlier "UNVERIFIED" note.
- **knip hint (decision for the orchestrator):** either keep `src/main.ts` declared (the 25-20 decision; the hint stays, exit 0), or drop it and rely on knip's reading of the `start` script (the hint goes, and the production entry then depends on that script's text). I made no change because the hand-off's premise (listed twice) is false and conflicts with a recorded decision.
- **STATE db:upgrade note contradicts the evidence (flag only).** The Operating Notes "Bot start" line still says the code is at schema 17, the live database is at schema 7, and `npm run db:upgrade` must run before the next start. The Blockers line "Live npm run db:upgrade: DONE (2026-12-08 18:13Z)" records the upgrade to 18, the code is at 18, and today's preflight printed a plain `PASS db-schema` (a pending upgrade prints `NOTE db-schema`). Per the hand-off I kept the note unchanged. It looks stale and is for the orchestrator to settle. I did not read data/ to check.
- **`.continue-here.md`** (the pause checkpoint) still lists diagnosis 2 and the anti-rug note as open. It is the orchestrator's file, so I left it alone; it is superseded by this SUMMARY and STATE.
- **AC-57 and `.env.example`:** `.env*` in AC-57/P3 covers the real env files. The one tracked `.env*` change in the phase is 25-11's planned `.env.example` key sync (144c019d), noted here so the verifier sees it was considered.

## User Setup Required

None. The CI half of AC-40/AC-47 (Linux, Node 26, `npm ci`) is visible only after the phase push.

## Next Phase Readiness

- Plan 26/26 of Phase 25 is done. The phase is not marked complete: the orchestrator's phase-end gates come next (post-merge test gate once on Node 26.15.0, code review at deep depth, regression gate, verifier).
- Open for the orchestrator: the knip hint choice, and the stale "Bot start" db:upgrade sentence in STATE.
- Carried to later phases: AUD-ANTIRUG-045/046 and AUD-DB-047 (Phase 29), red-proof-conversions stale strings (Phase 29 HYG-03), the deploy script's root logger import (Phase 30), the V3 honeypot fixture pin (Phase 28, AUD-TESTI-021).

## Self-Check: PASSED

- FOUND: 25-OPERATOR-RUNS.json, gate/W4-GATE-RESULT.json, AUD-ROOT-001.json, AUD-ROOT-007.json, AUD-ANTIRUG-045.json, AUD-ANTIRUG-046.json, test/integration/fixtures/dbUpgradeOldNodeChild.ts
- FOUND (ancestors of HEAD): d1cf551d, 36da6799, c6d22aca, ad1cfefe, 384e7944, b36378f1, 5a825974, d73ca5c0, 3f3391dc, 2c107622, 0a6d8aa3, 97049464, cce22659 (and orchestrator commits 5a259727, bda555f6, 14e1d167)
- `git rev-list --count 6b8a7b9e..HEAD` = 16 before this SUMMARY (13 plan commits + 3 orchestrator commits)
- Task 2 `<automated>`: TASK2_VERIFY_EXIT=0. Task 3 `<automated>`: TASK3_VERIFY_EXIT=0. Task 1's verify passed at c6d22aca (recorded in W4-GATE-RESULT.json `w4_checks`); per the test-run economy rule it was not repeated.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-10*
