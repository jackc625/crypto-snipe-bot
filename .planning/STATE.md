---
gsd_state_version: "1.0"
milestone: v7.0
milestone_name: Full Audit & Modernization
current_phase: 27
current_phase_name: Domain Restructure & Runtime Seams
status: verifying
stopped_at: Completed 27-35-PLAN.md
last_updated: "2026-12-20T16:07:43.289Z"
last_activity: 2026-12-17
last_activity_desc: Phase 27 execution started
state_head: dc4d9f2ce9b3d340fc3965e85da8931884c98d3c
progress:
  total_phases: 11
  completed_phases: 5
  total_plans: 170
  completed_plans: 170
  percent: 45
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-15 at the Phase 26 transition)

**Core value:** Reliably detect, validate, and profitably snipe new token listings across multiple EVM chains with proper risk management — never lose money to preventable bugs, race conditions, or security flaws.
**Current focus:** Phase 27 — Domain Restructure & Runtime Seams

## Current Position

Phase: 27 (Domain Restructure & Runtime Seams) — EXECUTING
Plan: 35 of 35
Status: Phase complete — ready for verification
Last activity: 2026-12-17 — Phase 27 execution started
Roadmap: .planning/ROADMAP.md — v7.0 Phases 22–32 (11 phases), 101/101 requirements mapped; risk isolation lives in waves/plans/commits; decimal phases reserved for D-STOP-THE-LINE insertions

## Milestone Baseline (measured 2026-11-06, cold start after 5 months)

- **Oversized files:** `src/bot.ts` 2,361 · `src/anti-rug/detector.ts` 2,295 · `src/exitEngine.ts` 2,045 · `src/chainRegistry.ts` 1,089 · `src/preflight.ts` 1,011 lines. `src/utils/` holds db / txManager / tokenSafety / mevStrategies / honeypot / safetyProviders.
- **Lint:** `npx eslint src` → 350 errors / 22 warnings (no `lint` script; not in CI). Top rules: no-unsafe-assignment 102, no-unsafe-member-access 78, no-unused-vars 34, no-unsafe-call 33, no-floating-promises 26, no-misused-promises 16.
- **Security:** `npm audit` → 11 prod vulns (1 critical `proxy-addr`; high `axios`, `ws`, `body-parser`, `form-data`, `ip-address`) / 67 total.
- **Outdated majors:** hardhat 2.26→3.x, typescript 5.8→7.x, vitest 4→5, eslint 9→10, chai 4→6, better-sqlite3 12→13, dotenv 17→18, uuid 13→14, @types/node 22→26, @nomicfoundation/* → 3.x/4.x. `ts-node` in use. CI installs with `--legacy-peer-deps`.
- **Tooling gaps:** no formatter; tracked junk (`.DS_Store`, `.idea/`); `package.json` `main: dist/index.js` (nonexistent).
- **CI (`.github/workflows/test.yml`):** unit + integration + `.todo` ban + root-doc ban + `tsc --noEmit` ×3; contracts-gated hardhat-compile / slither / mythril. No lint, format, audit, or coverage gate.
- **Tests:** 131 test files (759 unit + 216 integration + fork at v6.17 close).

## Carry-Forward (deferred past v7.0)

- **HONEY-04** — deploy `HoneypotChecker.sol` on BSC/Base/Arbitrum (plan 18-08; redeploy ETH with the 18-REVIEW-FIX Solidity hardening; contractual re-audit trigger when 18-08 ships). Fail-closed today.
- **ANTIRUG-15** — resolve BSC/Base/Arb V3 anti-rug allowlists (ETH resolved). Tied to HONEY-04.
- Candidates (not committed): CHAIN-05 fully-dynamic capital allocation · DETECT-01 mempool/block-0 sniping · OPS-V2-01 synthetic-monitor canary-trade watchdog.

## Blockers / Concerns

- **Phase 24 owns the real fork run (UFV-01..UFV-09; 24-SPEC R8, moved from Phase 25 by plan 24-01 under AC-55):** deferred at the Phase 22 UAT on 2026-11-09 and first owned by Phase 25 (its success criterion 6 named UFV-01..UFV-05); Phase 24 pulls it forward, so Phase 25 criterion 6 now names no UFV ID and every UFV entry's owner is Phase 24. Plan 24-04's operator run (2026-11-15) ran the fork-project halves of the isolation rails for real: UFV-01..05 passed, UFV-06..09 are answered at pinned blocks (24-FORK-RESULTS.json), and AUD-TESTQ-030..035 are closed fixed (before that run they were rehearsed only). Plan 23-16 added UFV-06..UFV-09 (the fork questions of AUD-ANTIRUG-003, AUD-BUY-015, AUD-BUY-033, AUD-EXIT-003; operator "5. fork questions: all go to Phase 25", changed in the Phase 24 SPEC interview, 24-SPEC.md R8 and its Interview Log). AUD-TESTQ-030..035 (UFV-01..05 and the Phase-22-changed fork files not yet run) are owned by Phase 24 and closed by 24-04 Task 11 from the operator's run. **Done in Phase 24:** the fork run is `.planning/phases/24-capital-safety-fixes/24-FORK-RESULTS.json` (24-04) and the post-fix production-sell replay is `24-FORK-POSTFIX.json` (24-16); nothing fork-related is open for Phase 24.
- **Phase 24 item (found by the 22 security audit after the seal):** the startup DB probe copies a WAL-mode database to the OS temp folder, and a crash or failed cleanup can leave that copy behind (trade data, no keys). Registered by plan 24-01 as AUD-DB-025 (S3, capital none; card OD-73, ruling D-51: the copy moves beside the database and leftovers are removed at every start); **fixed by plan 24-06 in c3b4801** (proof provedAt c3b4801; a full railed run now leaves no probe copy in the OS temp folder; the 103 csb-db-probe-* folders earlier runs left there are not swept by the fix and can be removed by hand). See 22-SECURITY.md. **Done in Phase 24:** verified at the Wave A gate (24-08), proof `.planning/phases/24-capital-safety-fixes/proofs/wave-A/AUD-DB-025.json` (PROOF VALID again at 24-21).
- **ESC-PRE-04 (D-STOP-THE-LINE record, routed to Phase 24):** dashboard emergency-sell/force-sell skip still-held failed-exit positions (traced in 22-04/22-22; fix routed to Phase 24). Recorded at the 2026-11-06 replan; restored here after `state.begin-phase` overwrote Current Position. **Fixed by plan 24-09** (D-23: AUD-DB-003 4355e1b and AUD-API-001 4355e1b + 65fbf53, proofs b1feae1 and 7ab569e): a held position stays `pending` after a failed exit, so Emergency Sell, Force Sell, the risk limits, the position list and resume all see it with no per-query union; **verified at the Wave B gate (24-15)** (both records PROOF VALID, both findings promoted). **Done in Phase 24:** proofs `.planning/phases/24-capital-safety-fixes/proofs/wave-B/AUD-DB-003.json` and `proofs/wave-B/AUD-API-001.json` (PROOF VALID again at 24-21).
- **Pending decision for Phase 29 (HYG-03), card SCRIPTS-01 (ESC-SCRIPTS-01):** how signing scripts exclude the running bot. The operator answered "Acknowledge. Decide in phase 29" on 2026-11-07. The D-06 premise challenge (try-acquire-then-release leaves a check-then-act race) is open, not resolved, and the D-06 wording is unchanged. Phase 29 must rule on SCRIPTS-01 together with BUY-01 (Phase 24 outcome) before planning HYG-03. hold-lock is recommended.
- **AUD-ANTIRUG-018 now S1 (23-01, ESC-ANTIRUG-03):** AUD-ANTIRUG-018 is now S1 (HTTP anti-rug poller: a restart does not clear an unchunked over-range poll, about 2 minutes of downtime on ETH triggers it, silent): Phase 24 capital fix (card OD-48), Wave 5 real-path test first. Exposure on the current setup answered at 23-16 (TRIAGE-REVIEW-01, operator "4. ANTIRUG-018: that command you sent me only output "eth ETH_WS_URL set""): eth only with ETH_WS_URL set, so from the code (detector.ts:590-603; no path sets ctx.wsProvider to null while a WS URL is set) the HTTP anti-rug poller never runs and AUD-ANTIRUG-018 is not reachable today; it becomes reachable as soon as a chain without a WS URL is enabled, so fix it (with AUD-BUY-036) before enabling one. Still S1; the WS-path outage findings AUD-ANTIRUG-005 and -002 do apply to this setup. **Fixed in Phase 24 by plan 24-19 in 9bdfda1** (the HTTP anti-rug poller reads [stored block + 1, head] in backfillCapBlocks chunks and advances its block and checkpoint per chunk), with AUD-BUY-036 (the DEX HTTP poller, 4cd732c); **verified at the Wave C gate (24-20, `proofs/wave-C/GATE-RESULT.json`, pass at 4fd260b)**. Both are D-120 closures (a failing `test(24-19)` commit before the fix, no proof record), so enabling a chain without a WS URL is no longer blocked by these two findings; AUD-ANTIRUG-005 was fixed in 24-19 as well (8de801c) and AUD-ANTIRUG-002 in Wave A (`proofs/wave-A/AUD-ANTIRUG-002.json`).
- **23-22 premise (found by 23-28, AUD-BUY-016):** 23-22 Task 1 `public-v2-buy` (chain base) cannot record a buy under today's code: on base and Arbitrum the V2 lock check asks GoPlus about the pair address, reads "not locked" and skips every V2 launch. 23-22's executor must take this to the operator before recording; `public-v3-buy` is unaffected. **Resolved 2026-11-12 by plan 23-22** under the operator ruling "Record today's skip" (asked by the orchestrator before dispatch): `public-v2-buy.jsonl` records today's skip (header and `{"submitted":[]}`, SUSPECT(AUD-BUY-016)) and its test throws "AUD-BUY-016 looks fixed" when the bot buys; Phase 24's fix re-records it through a behavior: commit citing AUD-BUY-016 (see the 23-22 Decisions line). **Fixed by plan 24-11 in aecd83b** (proof provedAt aecd83b): GoPlus is asked about the token and reads lp_holders for the pair, so base and Arbitrum V2 launches pass the lock check; `public-v2-buy.jsonl` now records the base V2 buy on route public and its SUSPECT(AUD-BUY-016) tag is gone.
- **AUD-ANTIRUG-025 (new S1, found by 23-06):** every boot that resumes an open position drops the anti-rug WebSocket subscription, so the ESC-BUY-01 interim rule for AUD-BUY-001 ("restart the main bot right after a deliberate buy") restores the exit monitor only, not anti-rug. Acknowledged and ruled at 23-16 (TRIAGE-REVIEW-01, operator "3. ANTIRUG-025: option 1"): the interim rule is now "no deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" (decision TRIAGE-REVIEW-01-D1; card OD-26 and ESC-BUY-01 still show the old rule, the review record supersedes them). Phase 24 should fix it with or before AUD-BUY-001. Bot is OFF, so no exposure today. **Fixed by plan 24-07 in 89cb72d** (proof provedAt 89cb72d: the anti-rug re-arm runs in the chain WebSocket owner's queue, a live filter is not re-armed and off() is awaited before on(), so a resume boot keeps the subscription). The Operating Notes rule "no deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" stays until AUD-BUY-001 (24-13) is fixed. **AUD-BUY-001 is fixed by plan 24-13 in a833e59** (proof provedAt a833e59: the deliberate buy runs inside the main bot, which keeps monitoring the position). **Verified at the Wave B gate (24-15):** both records PROOF VALID and both findings `verified`, so the AC-35 update is done (the Operating Notes line now names the run command; the bot stays OFF for v7.0).
- **Operator ruling D-70 (plan 24-13), decided and implemented:** a deliberate buy is refused while the chain still holds the token: an open position in it (a buy row with status `pending`, a held position after a failed exit included) or a buy of it still in flight (an unresolved buy intent). Checked before the typed confirmation and again inside the nonce lock; logged `deliberate.skip.held` and alerted, nothing sent, not overridable; a token whose buys are all closed or never landed can be bought again. Operator answers: "C: refuse while open" (recorded bae865c) and, for AUD-BUY-020's test, "A: test injects the row" (recorded de62d0e). Test setups moved first (efb3cd6, 62b9a6e); **the refusal is fe7f936** (containment commit, pinned proof cd009c6, PROOF VALID). **Verified at the Wave B gate (24-15):** `proofs/wave-B/pinned-fe7f936.json` re-validated PROOF VALID (the gate's full-suite result is `proofs/wave-B/GATE-RESULT.json`).
- **23-25 limit raised for an operator ruling (commit taxonomy check):** the check protects recording files, not which file a scenario compares against. A commit that edits a scenario test to compare against a NEW recording name and adds that file passes as a brand-new add, and the old recording stays unchanged and unread (recordingsGuard.test.ts does not fail on an unread recording). Closing it needs a rule about tests (run-level "every recording was compared" record, or a static name check), a design choice outside D-12 and 23-25's files. Recorded in the phase deferred-items.md (status open); candidate owners a Phase 23 follow-up or Phase 28. **Resolved 2026-11-12 by plan 23-33** under the operator ruling "Fix now, small plan (Recommended)" (the label was the orchestrator's): compareRecording records each comparison per run and `npm run check:recordings-compared` fails naming any tracked recording a full run did not compare (CI step "Recordings compared gate (AUDIT-06)" right after `npm run test:realpath`, and the wave gate after its full suite); the deferred-items.md entry is closed (see the 23-33 Decisions lines).
- **Plan 24-16 (2026-11-20): AUD-TX-032 (new S1, D-93) fixed in 6aa4148, and the post-fix production-sell fork replay recorded:** the anti-rug exit now keeps the wallet across its approval check and its sell (bounded by its 60 s watchdog), so a routine sell or approve-at-buy that stepped aside cannot sign in between; proof a9467e6 (PROOF VALID); **verified at the Wave C gate (24-20)**: `.planning/phases/24-capital-safety-fixes/proofs/wave-C/AUD-TX-032.json`, gate pass at 4fd260b (314 files, 2363/2363). The operator ran the bot's real sell code twice on the mainnet fork (both 6/6, data/ untouched); all six premise rows in 24-FORK-POSTFIX.json agree (the HORSE and V3 rug anti-rug sells revert in the drained pools exactly as D-59 accepted), so no fork re-ruling is pending before 24-20. Test defect AUD-TESTI-038 (S4, Phase 29) noted in that record.
- **Phase 24 close (24-21, 2026-11-20), plans done; phase gates next:** plans 24-17 to 24-20 are done (D-120 process: a failing `test(24-NN)` commit before each fix, no proof records, one full suite at the Wave C gate). Waves A, B and C are verified. The Wave C gate passed at 4fd260b (314 files, 2363/2363, rails 0/0). 24-21 slice 1 did these: final R9 7 to 17 PASS (`r9/final-7-to-current.json`, data/ untouched); `check.ts --stage phase24` (through D) RESULT PASS fail=0 pending=0; every proof record under `proofs/wave-A..D` validated; AUD-SCRIPTS-002 closed as no-fix-commit through ESC-SCRIPTS-01 (Phase 29); the R10 step prepared and rehearsed on a schema-7 copy. **Done at the close (slice 2):** the operator ran the R10 read-only preflight on the real `.env` and confirmed each money setting (`24-R10-PREFLIGHT.json`, status pass, data/ unchanged, so no restore); the operator ruled the 32 inert secret-scan hits not secrets (ESC-SECRET-04, exact locations only); SEAL-24 (sealed cc9ce1e, chained to SEAL-23b) prints SEAL VALID. Open: only the orchestrator's phase gates (code review, verification). New bugs registered in 24-17 to 24-19, none S0/S1: AUD-EXIT-028 (S2, Phase 29; selling the other trade's tokens is an operator question), AUD-API-018 (S3 candidate), AUD-DASH-011 (S3 candidate). Signing census: 28 sites against a recorded floor of 24, 0 problems, 0 unlocked src/ sites (the 12 unlocked sites are AUD-SCRIPTS-002's scripts); the floor ratchet was cut under D-120.
- **Phase 24 gates (2026-11-20, `/gsd-execute-phase 24` after 24-21): gaps_found, so gap-closure fix plans come next.** Results:
  - Nyquist: 24-VALIDATION.md validated, 0 gaps.
  - Security: 24-SECURITY.md has 263 threats and 0 open at or above high. Two medium rows are open with operator rulings, T-24-11805 and T-24-12002.
  - UI: 24-UI-REVIEW.md scores 17/24 from a code-only audit.
  - Code review: 24-REVIEW.md covers the whole 98-file production diff in 7 parallel deep slices and found 18 critical, 57 warning and 59 info.
  - Criticals check: 24-REVIEW-VERIFY.md found the 18 criticals 7 confirmed, 11 narrower and 0 refuted, so all are real. Examples: CR-07, where the 60 s exit watchdog makes the public fallback unreachable after a missed Flashbots sell, and CR-10..12, where anti-rug misses or drops rugs after a restart or on one RPC error.
  - Regression gate: met by the recorded Wave C run at 4fd260b (2363/2363) under D-61 option 1; nothing the suite reads changed since.
  - Verifier: 24-VERIFICATION.md is gaps_found. The 18 criticals and 48 money-relevant warnings are gaps, grouped G1..G7 by subsystem. The other 9 warnings and the 59 info items are carried by ID.
  - Requirements: REQUIREMENTS.md reverted CAP-05, CAP-11 and CAP-18 out of Complete.

  Operator rulings from the gates are D-249 to D-252 in 24-CONTEXT.md:
  - D-249 accepts option A for V3 signal 3.
  - D-250: the V2 public fallback refuses a 0 floor like V3 (this is CR-05).
  - D-251: code review read the two Wave C gate-tool commits; both are sound, with one gap, WR-57.
  - D-252 records the D-61/D-120 process cuts as accepted risks.

  Items for the gap planning:
  1. The new criticals are not in the audit register yet. `check.ts --stage phase24` still passes. Registering them changes `.planning/audit/`, which SEAL-24 covers, so a successor seal is needed.
  2. The CR-05..07 fix changes the V2 fallback again, so `24-FORK-POSTFIX.json` is stale and a new operator fork replay is needed afterward.
  3. Fix WR-31 and WR-32 before the live `npm run db:upgrade` (7 to 17).
  4. `dashboard/dist` is a May build. It must be rebuilt, and the cause fixed (WR-53: `dashboard/tsconfig.json` emits `.js` into src), before the dashboard UAT.
  5. The verifier recorded an override for SC1's "a separate reviewer re-runs that proof independently", resting on D-61/D-120/D-252, with the ROADMAP wording not amended. The operator should confirm or reword it.
  6. Re-verify after the fixes in parallel slices; this verifier read only the plans' must_haves.
- **Phase 24 gap planning (2026-11-20, `/gsd-plan-phase 24 --gaps`): 8 gap plans 24-22..24-29 written, short form (D-260), checker 0 blockers.** Rulings D-253..D-260 in 24-CONTEXT.md (no UI-SPEC; gaps + carried bugs; SC1 reword; refuse upgradeable proxies; one wallet lock per chain; boot refuses Base and Arbitrum until D-28 is revisited; persist chain Stop; short-form plans with per-bug runs of only its own tests). Scope: 112 register IDs (IN-31 carried to Phase 29 with 19 other carried items). The one checker warning (24-27 CR-07 would refuse the default watchdog) was fixed in b6fe3f54. **Decision-coverage gate override (operator, "Proceed anyway"):** D-60, D-62..D-70, D-92 and D-249 are cited by no plan; all were mid-execution rulings already uncovered before the gap plans; re-surface at verification. Next: `/gsd-execute-phase 24 --gaps-only`.
- **Phase 24 gates round 2 (2026-12-05..07, `/gsd-execute-phase 24` after 24-30); content of the consumed 2026-12-07 hand-off.**
  - Nyquist compliant (a928d5b1, e645658d, VALIDATION 3571f6c3). UI 18/24, warnings only (b543392c). Regression gate met by gate run E at a090291e (443 files, 2538/2538, record 20087c0c); nothing the suite reads changed since.
  - Security BLOCKED, threats_open 1: T-24-11213 (critical, re-opened 2026-12-06, 421dc1c0): a D-57 takeover is refused by a budgeted lender's expired budget (src/exitEngine.ts:3283-3290 via d030327b on BSC; :1298-1301, :1505-1508 public fallback on ETH). Ruling D-623: fixed in plan 24-31 with the review findings; it enters the audit register in 24-31's RED commit. T-24-11711 and T-24-11214 were closed by 24-30 (b1f370b8, d030327b).
  - Code review round 2 (d9e0ea52; disposition ledger a63fa7aa): 83 open findings over the 87 files changed since 27fa2d87: CR-19..CR-28 (10 critical), WR-58..WR-101 (44), IN-60..IN-88 (29); round 1's 114 fixed + 20 deferred intact. ID map at the end of 24-REVIEW.md.
  - Verifier (operator: "A: verify now, then plan 24-31"): six slices V1..V6 in `.planning/phases/24-capital-safety-fixes/orchestrator/verify-2026-12-07/` (brief, V1..V6, INDEX.md with counts and every NEW item; 4176e703). No FAILED truth; every PARTIAL cites a round-2 ID or T-24-11213; V6: SC1-5 PARTIAL, SC6 VERIFIED, CAP-05/10/11/13/17 Complete marks no longer true, CAP-18 flagged (CR-27); recommends gaps_found.
  - Done 2026-12-07: remaining item (1) below (24-VERIFICATION.md, 2adec319: gaps_found 1/7, 42 gap entries grouped R1..R7 + close-out); CAP-05/10/11/13/17 reverted (0d710c98); the pre-planning rulings are D-624 (WR-61: refuse snipes on a tripped breaker), D-625 (CR-22: check once and release), D-626 (WR-89: confirm-window floor + target-span rule), D-627 (WR-88: lock waits computed from settings), D-628 (force-sell: no budget, closable dialog), D-629 (D-380: one attempt), D-630 (D-385 confirmed), D-631 (SC1 reworded in 24-31's close-out); next free decision D-632.
  - Remaining: (1) one gsd-verifier consolidates V1..V6 into 24-VERIFICATION.md (fingerprint via `verification.fingerprint`), then `verification.status`; gaps = the 83 round-2 findings + T-24-11213 + the INDEX.md NEW items + CAP marks no longer true (requirement revert per execute-phase-requirement-revert.md). (2) Plan 24-31 (D-623: one plan sliced by subsystem: R1 buy path, R2 exits, R3 lock/settle/relays, R4 anti-rug, R5 database (CR-27 before any db:upgrade), R6 API/dashboard, R7 gate tools, close-out: gate run F, R10 after the last behaviour commit (AC-60), STATE/ROADMAP once, SEAL-24d). Before planning ask the operator the real-money rulings: WR-61 (snipes while a chain's anti-rug breaker is tripped), CR-22 (the no-double-sell guard's window under the lock vs D-466), WR-89 (MEV_CONFIRM_WINDOW_MS minimum), anything changing what is bought or sold; include the D-609 exit-sell-side AUD-TX-052 test. (3) Execute 24-31 (one slice per agent, pause before each spawn), then the gates again; update_roadmap / phase.complete only on `passed`.
  - Anti-patterns to avoid: a plan that registers a finding places it in the same commit (od_ref, wave D additions row, card findings entry) and runs `check.ts --stage phase24 --through-wave D`, not only triage; any signed-record hook must ignore records that are not its own op's (takeover- and cancel-tagged) — 24-31 adds a real-path test per route where a budgeted or fail-closed lender is taken over (WR-66, WR-75 are siblings); before any Agent() dispatch, present what it will do and wait for the operator's "go".
  - Infrastructure: orchestrator helpers in `orchestrator/` (gap-mkcard.sh needs `export ORCH_SP=<scratchpad>`; update its commit trailer, it names an old session). Gate-run per-file digests: re-create the scratch perfile.js from `proofs/wave-D/gate-run-E-a090291e/vitest-per-file.json`'s shape if needed. Next free decision D-624; next free finding IDs AUD-EXIT-049, AUD-TX-053, AUD-API-034 (check `.planning/audit/findings`).
- **Phase 24 gap planning round 2 (2026-12-07, `/gsd-plan-phase 24 --gaps`): plan 24-31 written, checker passed.** One plan (D-623), 26 tasks: Task 1 tracer RT-1 (T-24-11213 with WR-66, WR-73, WR-75), Task 2 CR-27 and WR-101 (before any live db:upgrade), Tasks 3-5 R2 exits, 6-8 R3 settle and relays, 9-12 R1 buy path, 13-15 R4 anti-rug, 16 R5 settings (D-626, D-627), 17-20 R6 API and dashboard, 21 R7 gate tools, 22-26 close-out (operator checkpoints: Task 23 dashboard checks, Task 25 R10; then SEAL-24d). Coverage table 104 rows (83 round-2 IDs, T-24-11213, 20 NEW items); 71 new register IDs pre-assigned (ANTIRUG 39-46, API 34-40, BUY 59-68, DASH 29-38, DB 42-46, EXIT 49-58, SCRIPTS 20-25, TX 53-67); threat IDs T-24-13101..T-24-13113. Checker: round 1 found 2 blockers and 4 warnings, round 2 found 2 warnings, round 3 passed. Rulings at planning: D-632 (no UI-SPEC; the UI gate matched "layout" again) and D-633 (a position monitored under its buy-intent identity is listed with no trade id; WR-99 closed by it). Also: COVERAGE.md's declaration shortened so `check api-coverage.verify-pre` passes (it would have blocked the seal); D-499's label backtick-quoted so the decision-coverage gate can parse 24-CONTEXT.md. **Decision-coverage gate override (operator, "Proceed anyway"):** D-60, D-62, D-64..D-67, D-69, D-70, D-249, D-404 and D-499 are cited by no plan (87 of 98 covered); all are mid-execution rulings carried out by executed plans 24-09..24-28; re-surface at verification. Execution notes: after WR-65's fix the Task 25 R10 run prints FAIL for DASHBOARD_PORT while Docker Desktop holds 8080 (set a free port and re-run); V2 NEW-2 is carried to Phase 29; no fork replay is planned unless the Task 22/24 diff shows a sell-path change. Next free decision D-634. Next: `/gsd-execute-phase 24 --gaps-only`.
- **Phase 24 reviews replan of 24-31 (2026-12-07, `/gsd-review --phase 24 --all` then `/gsd-plan-phase 24 --reviews`):** the reviewers got plan 24-31 only (operator: "only the new gap plans, not the whole phase"). Codex (gpt-6.1-sol xhigh) and Antigravity (gemini-4-neon-high; the configured `review.models.agy` gemini-4-argon-high no longer exists in agy, so it was re-run with `--model gemini-4-neon-high` for that run only, config unchanged) both rated the plan HIGH risk as written; the orchestrator confirmed their HIGH claims at the cited lines before counting Antigravity. The plan now carries a Review Dispositions Ledger (every finding incorporated except Task 11's preempted-buy part, rejected on the AUD-TX-003 rule at src/bot.ts:4921-4927). Rulings: D-634 (IN-70: first public tip capped at ceiling x 8/9; AUD-TX-049, AUD-BUY-029 and gasPriceCeiling expected tips change under it), D-635 (T-24-11213: no route reaches it at HEAD, only Emergency Sell All carries a budget and it is never lent its nonce; backstop exemption proven by a direct hook test, re-graded not reachable at HEAD in the close-out; its live cases WR-66 and WR-75 fixed), D-636 (CR-27: db:upgrade and the boot refuse while another process has the database open, via an exclusive-mode open held from before the backup through the commit, plus a read-only look at the old per-user lock in two home folders; the close-out rewrites the db:upgrade HOLD line so the operator confirms no bot of any version is running for this wallet; side effect: a database viewer holding data/bot.db blocks a start). Checker: first full read found 0 blockers and 2 warnings (the backup window, an unbounded post-miss wait), both fixed, re-check passed. The decision-coverage override of the first planning run still applies (the same 11 IDs; 90 of 101 covered). Plan now 1175 lines. Housekeeping found: `review.models.agy` is stale; the secret guard refused a read of test/.env.test although it is meant to be exempt (the local hook edit may have been erased by a GSD update). Next free decision D-637. Next: `/gsd-execute-phase 24 --gaps-only`.
- **Live `npm run db:upgrade`: DONE (operator, 2026-12-08 18:13Z).** No bot or database viewer was running (checked read-only). Run on Node 22.16.0 by absolute path (`npm run` picked Node 24 and the script refused at its first check, DB_UPGRADE_BAD_RUNTIME, nothing touched): `C:/Users/jackc/AppData/Local/nvm/v22.16.0/node.exe node_modules/ts-node/dist/bin.js scripts/db-upgrade.ts --backup-root C:/Users/jackc/crypto-snipe-bot-backups`. Result: backup C:/Users/jackc/crypto-snipe-bot-backups/2026-12-08-2 (verified, 17/17 entries, schema-7 state); upgraded 7 to 18, legacy none; owner 0x46c6D387EAb1669307c33E6f60173ADEe9Da3A5C claimed (the bot wallet address-verified in 21-07). The read-only preflight then passed the same way (settings valid; GLOBAL 1/0 with plain PASS db-schema, no pending-upgrade note; ETH 6/0; 7 checks across 2 chains). Still before any live start: DASHBOARD_PORT is 8080 and Docker Desktop holds 127.0.0.1:8080 (WR-65 deferred to Phase 29). The HOLD note below is kept as history.
- **Live `npm run db:upgrade`: HOLD (operator-run after 24-31; 2026-12-08, D-636).** Before running it, the operator confirms no bot of any version is running for this wallet. Reason: db:upgrade itself refuses while any other process has data/bot.db open and while a schema-7 bot holds its per-user lock in either of the two home folders it can work out, but it cannot see an older-build bot started from another copy of the repo on its own database (it prints a `Not checked:` line naming that blind spot). The code reasons of the HOLD are closed by 24-31: CR-27 as AUD-SCRIPTS-020 (fix 4c401619) and WR-101 as AUD-SCRIPTS-023 (fix a1e7d9de); r9/24-31-7-to-current.json passes 7 -> 18. After that confirmation the operator runs it when they choose, no agent: `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups`. Close any database viewer first: while db:upgrade runs nothing else can open data/bot.db, and the boot likewise refuses while any other process, a database viewer included, has data/bot.db open (the D-636 side effect). DASHBOARD_PORT: the busy-port refusal (WR-65) was deferred to Phase 29 by D-669, so before a live start still set DASHBOARD_PORT to a free port or quit Docker Desktop (it holds 127.0.0.1:8080). The line below is the 24-29 state it supersedes.
- **(Superseded by the HOLD above) Live `npm run db:upgrade` was ruled safe to run at 24-29 (2026-12-05).** Every fix it waited for is in: 24-23's WR-31, WR-32, IN-26 and IN-27, and 24-28's IN-39 step (the `chain_stop` table, schema 18). It takes the live database from schema 7 to 18; the final R9 proved that on a copy of the baseline backup (r9/24-29-final-7-to-current.json). Run it only with the bot stopped; it takes a fresh, verified backup first: `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups`. No agent runs it. Before a live start also: set `DASHBOARD_PORT` to a free port or quit Docker Desktop (it holds 127.0.0.1:8080, the dashboard default; preflight does not check the port is free), and keep `ENABLED_CHAINS` off base and arbitrum (the boot refuses them, D-258; preflight does not catch it, AUD-DB-041, Phase 29).
- **Operator checks pending from 24-18 and 24-19 (24-20 SUMMARY checklist; no agent can do them):** (1) before any dashboard visual check, delete the 38 stale git-ignored `.js` build copies in dashboard/src (`git ls-files --others --ignored --exclude-standard dashboard/src` lists them; Vite resolves `.js` first). (2) Dashboard: the Stop/Start note, the Emergency Sell All pause banner and the job panel states. (3) The circuit-breaker banner and reset dialog on a seeded test database. (4) The dry-run review panel (seven columns, counts strip) on a seeded test database at 127.0.0.1.
- **AUD-DB-047 (new S3, owner Phase 29; registered by plan 25-08 on the operator ruling "fix + track it"; inferred, not reproduced; fails safe):** a start right after the bot is force-killed can pass the boot's "database free?" probe (src/utils/processLock.ts openDatabaseExclusively, D-636) and then fail its first database read (src/utils/dbPath.ts:381) with SQLITE_IOERR_TRUNCATE, because Windows may still map the killed process's WAL index (`<db>-shm`). The start refuses and nothing is written. **Interim rule: after force-killing the bot, wait a few seconds before starting it again.** Same mechanism as the W1 gate failure in the AUD-SCRIPTS-004 test harness, fixed in d6c01145.
- **Contracts toolchain (2026-12-10, Phase 25 security gate): run no contract deploy until Phase 30.** The contracts/ tree (Hardhat 2.26.0, pinned in 25-09 for byte-identical bytecode) has 44 known npm advisories (12 high, 0 critical) and 51 transitive versions that 25-09 resolved fresh and nobody reviewed; the operator accepted the 51 versions on record (25-SECURITY.md, T-25-SC of 25-09). A deploy is the only process that loads DEPLOY_PRIVATE_KEY (AUD-CONTRACTS-001), so none runs before Phase 30 rebuilds the tree on Hardhat 3 with a keystore deployer. Registered as AUD-CONTRACTS-007 (S2, owner Phase 30). Compile, CI (no secrets) and the railed fork harness are unaffected.
- **Phase 25 ship gate (2026-12-10, 25-UAT.md test 2, deferred follow-up): confirm Linux CI on the ship pull request before merging.** CI (`.github/workflows/test.yml`) runs only on a pull request into `main` or a push to `main`, and this branch has never been pushed, so Linux has never run it. On the PR, every job must be green: setup-node reads `.nvmrc` (26.15.0), `npm ci` exits 0 with no legacy-peer flag in root, `contracts/` and `dashboard/`, and the full suite passes (AC-40 and AC-47, CI halves). Merge only after that; a red run is fixed on the branch first. **First PR run (PR #5, run 48602904511):** the test job passed, so AC-40 and AC-47 hold on Linux. Only slither failed, on the 11 Phase 18 false positives (see the Phase 25 ship decision line), and that is fixed on the branch with `contracts/slither.db.json`. Merge when the re-run is all green.
- **Phase 26 ship gate (2026-12-15, plan 26-16 Task 1): CI checks for the phase's pull request.** CI (`.github/workflows/test.yml`) runs only on a pull request into `main` or a push to `main`, and `phase-26-toolchain-esm` has not been pushed, so none of these has run on Linux. Each is a deferred follow-up to that pull request's CI run, not a plain skip; merge only when all of them hold, and fix a red run on the branch first.
  - Deferred follow-up: `detect-contract-changes` reports `contracts=true` on the PR (AC-53). The PR touches `contracts/` through D-14 (`contracts/scripts/deploy-honeypot-checker.ts`), so the compile, Slither and Mythril jobs run.
  - Deferred follow-up: every job is green on Linux.
  - Deferred follow-up (26-15): the paths-filter step in `detect-contract-changes` lists the PR's files with the read-only token (`contents: read` plus `pull-requests: read`).
  - Deferred follow-up (26-15): `npm run check:smoke` (blocking) and `npm run lint` (report only) pass on Linux; both were run only on Windows so far.
  - Deferred follow-up (26-15): the Mythril severity gate (`scripts/check-mythril-report.ts`) runs on plain `node` with no root install.
- **Phase 27 findings batch ruled (27-34, 2026-12-18, D-44 to D-49): new owners for later phases.** Fixed in Phase 27 (W4R gate green at `abf54431`): AUD-BUY-070 (H4, capital: an EIP-1967 proxy that can rewrite its implementation slot through an unlisted function is refused, card OD-85), AUD-API-041 (OD-81), AUD-TX-068 (OD-83), AUD-DB-048 (OD-84). Owned elsewhere (details in `.planning/phases/27-domain-restructure-runtime-seams/deferred-items.md` "From 27-34"):
  - **Phase 29:** AUD-BUY-069 (OD-82, BSC deliberate buy's public leg on the cancelled nonce; owner_phase 29); H1 and H2 (ethers' 250 ms request cache around a sell's step-aside and the public fallback's swap nonce); H3 (MEV_CONFIRM_WINDOW_MS vs the buy's target span, safe at the defaults, closed by D-626); the shutdown sell-drain review; the register's phase-24 label on Phase 27 confirmed records (D-49 is the operator's NAC-4 approval for that checker change); preflight vs boot reading of an unset ENABLED_CHAINS (with AUD-DB-041); BSC's 3000 ms block time; the red-proof manifest rows and F-27-13-1 (HYG-03, unchanged).
  - **Phase 28:** npm audit cross-spawn 7.0.6 under eslint (dev only).
  - **Phase 31:** docs naming deleted files (`docs/ARCHITECTURE.md`, `docs/CONFIGURATION.md`; DOCS-01, unchanged).
  - H5 needs no action. Limit of the AUD-BUY-070 fix: a slot computed at run time is not seen by any static scan.

## Operating Notes (carry to next session)

- **Bot is OFF for all of v7.0** — no live trading until the milestone's fork rehearsal + live roundtrip re-entry gate passes.
- **The real `.env` has `TELEGRAM_ALLOW_MODE=both` (set by the operator before the R10 run, 2026-11-20; both allowlists are empty, so no Telegram message triggers a buy; alerts are unaffected). It is required on every real start** (plan 24-11, AUD-BUY-006, ruling D-10): `src/config.ts` requires the three Telegram listener keys, so the listener is always configured on a real start, and boot refuses without the mode. No default. `sender` = the sender list must contain the sender; `channel` = the channel list must contain the chat; `both` = both lists must match; `either` = one list matches; a list the mode uses that is empty allows no one. Documented in `.env.example`; `npm run preflight` names it when missing (plan 24-14, AC-61: a `FAIL setting TELEGRAM_ALLOW_MODE: ... set it to sender, channel, both or either` line, before any check runs); the R10 run on the real `.env` (24-21 Task 5, 2026-11-20) passed: every setting valid, ETH 6/6 checks, data/ untouched (`.planning/phases/24-capital-safety-fixes/24-R10-PREFLIGHT.json`).
- **ETH gas ceilings confirmed by the operator at R10 (2026-11-20):** `ETH_MAX_GAS_PRICE_GWEI=20` (routine; default 100: at ETH_SNIPE_AMOUNT 0.001 a buy's gas at 100 gwei is 15-20x the position) and `ETH_ANTIRUG_MAX_GAS_PRICE_GWEI=50` (anti-rug; default 300; worst-case emergency sell gas about 0.01 ETH); ETH tip floor / step written as 1 / 1; every other new Phase 24 key keeps its default; `MEV_MAX_PRIORITY_FEE_GWEI` removed. After the run the operator changed `STOP_LOSS_PCT` from 0.3 (0.3% below entry) to 25 (the default).
- **Confirm the non-ETH gas defaults before enabling BSC, Base or Arbitrum** (plan 24-12, D-17, AUD-TX-019, AUD-TX-016): total gas-price ceilings (base fee + tip) routine / anti-rug BSC 20 / 60, Base 5 / 15, Arbitrum 5 / 15 gwei (ETH set to 20 / 50 by the operator at R10), and tip floor / step BSC 0.1 / 0.1, Base 0.01 / 0.01, Arbitrum 0.01 / 0.01 gwei (ETH 1 / 1 unchanged) are the executors' defaults. On Base the exit reserve is 0.0125 ETH (500k gas x 25 gwei sell tip ceiling) against a 0.005 ETH snipe. On Base and Arbitrum a public snipe still unmined after PUBLIC_TX_WAIT_MS (60 s) is resent with the same calldata past its 60 s swap deadline, so it reverts on purpose: the nonce is freed like a cancel at one failed swap's gas, and the buy never lands late. Also per chain: `<CHAIN>_ANTIRUG_RETRY_BLOCKS` (24-19, AUD-ANTIRUG-004: how many blocks a failed anti-rug escape is retried, one attempt per block, then an alert) defaults ETH 25, BSC 100, Base 150, Arbitrum 1000, and `<CHAIN>_FACTORY_RESCAN_BLOCKS` (24-11: blocks each factory poll re-reads behind the head) ETH 3, BSC 12, Base 18, Arbitrum 144.
- **AUD-BUY-001 and AUD-ANTIRUG-025 are fixed and verified** (Phase 24, AC-35, D-24): each is proven at its own fix commit by its author's R2 record, `proofs/wave-B/AUD-BUY-001.json` (a833e59) and `proofs/wave-A/AUD-ANTIRUG-025.json` (89cb72d), and both records were validated (PROOF VALID) by the independent wave gates (24-08, 24-15) under D-61. The interim rule "no deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" (TRIAGE-REVIEW-01 decision D1, operator at 23-16) is lifted for these two findings, and with it the older ESC-BUY-01 rule "start the main bot right after any manual buy" that card OD-26 (BUY-01) still shows. A deliberate buy, when the milestone allows trading again, runs only inside the bot: stop the bot, then start it with Node 26's `node.exe` by full path and the one-shot flags (plan 26-13, D-07; not `npm start`): Git Bash `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/app/main.ts --deliberate-buy --chain <chain> --token <0x…> --amount <eth>`, PowerShell `cd C:\Users\jackc\WebstormProjects\crypto-snipe-bot; & "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/app/main.ts --deliberate-buy --chain <chain> --token <0x…> --amount <eth>` (`scripts/deliberate-buy.ts` is a thin launcher of that and no longer signs; its single-Ctrl+C stop was not part of the 26-13 proof, so use the line for your shell). The bot boots and arms every open position, runs its own buy guards (an overridable one asks for `OVERRIDE <guard>` for that one buy), shows the address/value banner and buys only after you type exactly `BUY <amount> <chain> <token>`; it refuses a token whose position on that chain is still open or held, or whose buy is still in flight (D-70), and keeps running and monitoring (runbook `docs/operations/going-live.md` section 10). The bot stays OFF for all of v7.0, so no deliberate buy runs in this milestone.
- **Phase 23 triage gate is green** (23-16): `check.ts --stage triage` RESULT PASS, all 61 population entries settled, every confirmed S0/S1 acknowledged; Phase 24 can start from it once the remaining Phase 23 plans close.
- **Node runtime (from plan 25-24, D-10; replaces Phase 22's Node 22.16.0 / D-21):** run on Node 26.15.0 by absolute path, never `nvm use`: in Git Bash `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"`, in PowerShell `$env:Path = "C:\Users\jackc\AppData\Local\nvm\v26.15.0;$env:Path"`, before any `npm` or `node` command (npm takes `node` from PATH), or `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe` (`C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe` in PowerShell). OD-13 is ruled Node 26 (card OD-13, D-10; plan 25-25); the operator chose the 26.15.0 security release over the planned 26.14.0. `.nvmrc` holds 26.15.0 (CI reads it); every script and audit tool refuses Node below 26 (`scripts/lib/nodeFloor.ts`). The global default stays Node 24.18.0. better-sqlite3 13 is N-API, so no `npm rebuild`.
- **Phase 22 test ban (CONTEXT D-13):** no `npm test` / `vitest` in the main checkout until the rails land (plan 22-08 is the first sanctioned run; 22-15 the first full-suite run).
- **Bot start (ES modules on plain Node since plan 26-09; ts-node is gone from the root package; command form from the plan 26-13 Ctrl+C proof, D-07):** run Node 26's `node.exe` by full path on `src/app/main.ts` (the entry since plan 27-13): Git Bash `cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe src/app/main.ts`, PowerShell `cd C:\Users\jackc\WebstormProjects\crypto-snipe-bot; & "C:\Users\jackc\AppData\Local\nvm\v26.15.0\node.exe" src/app/main.ts` (the single-instance lock is taken first; no other file starts the bot). Do not use `npm start` for real runs: under npm the prompt returns while the bot is still stopping, so closing the window then can end it mid-shutdown; `package.json` keeps `start`. A script runs as `node scripts/<name>.ts` with Node 26 on the path (Node runtime note above). **Deliberate buy (plan 24-13, D-24):** stop the bot, then the same line for your shell with ` --deliberate-buy --chain <chain> --token <0x…> --amount <eth>` after `src/app/main.ts` (`scripts/deliberate-buy.ts` is a thin launcher of it whose single-Ctrl+C stop was not part of the 26-13 proof); the bot boots, shows the guards and the banner, buys only after you type `BUY <amount> <chain> <token>` exactly, and keeps running (runbook `docs/operations/going-live.md`); it refuses a token the chain still holds (an open position or a buy in flight, D-70), so close that position first; the interim deliberate-buy rule was lifted at the Wave B gate (24-15, AC-35), and the bot stays OFF for v7.0. **Read-only cold-start check:** `npm run preflight` (there is no dry-run boot mode — never boot src/app/main.ts to "test"). From plan 24-14 (D-54) it is truly read-only: it names every bad, missing or stale setting first (`FAIL setting` / `WARN setting` lines), reads the database only through a probe copy beside it, never migrates, and reports a pending upgrade as a `NOTE db-schema` line. **Database upgrade:** the bot refuses an older schema (`DB_REFUSED_OLDER_SCHEMA`) or legacy data (`DB_REFUSED_PENDING_UPGRADE`) instead of migrating at load; with the bot stopped, from the repo root, `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` takes and verifies a fresh backup first, then upgrades (proven on temp copies only; not run on the live database in Phase 24, AC-74). The code is at schema 18; the live database was upgraded 7 to 18 on 2026-12-08 (operator; backup 2026-12-08-2; see the "Live npm run db:upgrade: DONE" note in Blockers / Concerns), and the 25-26 preflight on 2026-12-10 printed PASS db-schema with no pending-upgrade NOTE. A future schema bump again means: bot stopped, then `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups` before the next start. The bot stays OFF for v7.0. **Stop:** press Ctrl+C once in the bot's terminal and wait for the prompt; a returned prompt means the bot has exited (proven 2026-12-15 by plan 26-13 under the direct node command in Git Bash and PowerShell). Do not press it again: a second Ctrl+C skips the graceful shutdown.
- **Per-phase branching** (changed 2026-11-06) — GSD creates `phase-{N}-{slug}` per phase off `main` (default branch renamed from `master` 2026-11-06); no worktrees.
- **Green suite caveat** — the unit suite has repeatedly masked capital-safety/money-path bugs on this project by mocking the mechanism under test; rely on real-path integration checks + deep code-review + RED-proven tests for money-path changes.
- **`ignition/deployments/` is tracked from Phase 22 (OD-21, commit 93f8189).** Until the Phase 22 branch merges into `main`, checking out `main` (or any branch without these files) makes git delete the journals and artifacts from the working tree; stay on the phase branch, or restore with `git checkout phase-22-safety-rails-audit -- ignition/deployments` or from the verified backup (`C:/Users/jackc/crypto-snipe-bot-backups/2026-11-06`). With `core.autocrlf=true` a re-checkout writes CRLF working copies while the blobs stay LF; the `.gitattributes` fix belongs to Phase 25 (AUD-OD21-001). The Phase 22 closing plan (22-29, check IGN_AC07) re-hashes these files against the backup manifest and stops the phase if any is missing or changed.
- **Behavior preservation** — v7.0 refactors must not change trading behavior; any behavior change is an explicit, logged operator decision.
- **Phase 25 closing notes (plan 25-26, 2026-12-10):**
  - pino-pretty is no longer a dependency (25-20, A7): nothing in the code enables it; to read logs pretty, pipe them through `npx pino-pretty`.
  - `scripts/red-proof-conversions.ts` holds stale exact `find:` strings after the fmt: commit 20a90da8 (20 of 67 rows no longer match, measured at 7d9fb10c in Phase 26; 14 at Phase 25 close; no test runs it); for Phase 29 HYG-03.
  - `contracts/scripts/deploy-honeypot-checker.ts` no longer imports the root logger (26-03, D-14): it builds its own, because the root package is ES modules now.
  - The `telegram` package (2.26.22) is archived upstream and continues as teleproto; note only, no action in v7.0 so far.
  - The Linux halves of AC-40 (full suite on Node 26 in CI) and AC-47 (`npm ci` in Linux CI) are observed on the ship pull request's CI run (see the Phase 25 ship gate under Blockers / Concerns); locally both passed on Node 26.15.0 (W4 gate, 25-26).
  - SEAL-24d covers `.planning/audit/`, and Phase 25 changed the register after its sealed_sha, so `seal-verify --seal .planning/audit/SEAL-24d.json` reports INVALID at HEAD by design. Phase 25 has no seal criterion.

## Performance Metrics

**v6.17:** 8 phases · 69 plans · 45 days (2026-04-14 → 2026-05-29) · 491 commits · ~170 code files (+45,384 / −661 in src/test/scripts).
**v6.16 (reference):** 16 phases · 55 plans · 26 days · 395 commits. Per-plan detail in `milestones/v6.16-ROADMAP.md`.

---
*STATE.md hand-reset to the v7.0 milestone start on 2026-11-06. Prior milestone history preserved in git and the `milestones/` archives.*
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 22 P01 | 16min | 2 tasks | 4 files |
| Phase 22 P02 | 39min | 3 tasks | 9 files |
| Phase 22 P04 | 24min | 2 tasks | 20 files |
| Phase 22 P05 | 6 min (continuation) | 2 tasks | 11 files |
| Phase 22 P03 | 4min | 3 tasks | 1 files |
| Phase 22 P06 | 41min | 2 tasks | 4 files |
| Phase 22 P07 | 4min | 2 tasks | 11 files |
| Phase 22 P08 | 24min | 3 tasks | 24 files |
| Phase 22 P17 | 66min | 3 tasks | 43 files |
| Phase 22 P18 | 10h 4m (wall-clock incl. operator wait) | 3 tasks | 39 files |
| Phase 22 P19 | ~36min (wall-clock incl. operator wait) | 3 tasks | 29 files |
| Phase 22 P20 | 44min | 3 tasks | 27 files |
| Phase 22 P21 | 35min (wall-clock incl. operator wait) | 3 tasks | 33 files |
| Phase 22 P22 | 58min | 3 tasks | 39 files |
| Phase 22 P23 | 30min | 2 tasks | 26 files |
| Phase 22 P24 | 33min | 2 tasks | 30 files |
| Phase 22 P25 | 36min (continuation; incl. operator wait) | 3 tasks tasks | 33 files files |
| Phase 22 P26 | 51min (wall-clock incl. two operator waits) | 2 tasks | 16 files |
| Phase 22 P27 | 27h 44m | 3 tasks | 120 files |
| Phase 22 P09 | 22min | 3 tasks | 14 files |
| Phase 22 P10 | 11min | 3 tasks | 18 files |
| Phase 22 P28 | 10 min | 2 tasks | 224 files |
| Phase 22 P11 | 14min | 3 tasks | 23 files |
| Phase 22 P12 | 11min | 3 tasks | 16 files |
| Phase 22 P13 | 17min | 3 tasks | 24 files |
| Phase 22 P14 | 8min | 2 tasks | 17 files |
| Phase 22 P15 | 18min (continuation) | 2 tasks | 15 files |
| Phase 22 P16 | 18min | 2 tasks | 11 files |
| Phase 22 P29 | 28min | 3 tasks | 79 files |
| Phase 23 P01 | 55min (wall-clock incl. two operator waits) | 2 tasks | 12 files |
| Phase 23 P03 | 13min | 2 tasks | 8 files |
| Phase 23 P28 | 8h 8m (wall-clock incl. operator wait; continuation 16min) | 3 tasks | 5 files |
| Phase 23 P02 | 22min | 3 tasks | 12 files |
| Phase 23 P04 | 28min | 2 tasks | 7 files |
| Phase 23 P27 | 28min | 3 tasks | 9 files |
| Phase 23 P15 | 32min (wall-clock incl. two operator waits; continuation 15min) | 3 tasks | 6 files |
| Phase 23 P05 | 38min | 3 tasks | 16 files |
| Phase 23 P06 | 39min | 3 tasks | 19 files |
| Phase 23 P07 | 56min | 3 tasks | 20 files |
| Phase 23 P08 | 51min | 2 tasks | 17 files |
| Phase 23 P09 | 41min | 3 tasks | 19 files |
| Phase 23 P10 | 46min | 3 tasks | 24 files |
| Phase 23 P11 | 32min | 3 tasks | 16 files |
| Phase 23 P12 | 75min | 3 tasks | 17 files |
| Phase 23 P13 | 39min | 3 tasks | 17 files |
| Phase 23 P14 | 71min (wall-clock incl. operator wait; continuation 21min) | 2 tasks | 33 files |
| Phase 23 P16 | ~40min (wall-clock incl. operator wait; continuation 7min) | 3 tasks | 11 files |
| Phase 23 P17 | 29min | 3 tasks | 5 files |
| Phase 23 P29 | 28min | 3 tasks | 3 files |
| Phase 23 P18 | 16min | 2 tasks | 4 files |
| Phase 23 P31 | 52min | 3 tasks | 12 files |
| Phase 23 P30 | 22min | 3 tasks | 6 files |
| Phase 23 P19 | 46min | 2 tasks | 9 files |
| Phase 23 P20 | 42min | 3 tasks | 12 files |
| Phase 23 P21 | 22min | 2 tasks | 6 files |
| Phase 23 P22 | 43min | 2 tasks | 22 files |
| Phase 23 P23 | 37min | 2 tasks | 110 files |
| Phase 23 P24 | 43min (continuation; first executor run and operator wait not counted) | 2 tasks | 8 files |
| Phase 23 P25 | 27min | 2 tasks | 5 files |
| Phase 23 P32 | 31min | 2 tasks | 9 files |
| Phase 23 P33 | 37min | 2 tasks | 7 files |
| Phase 23 P26 | 1h46m (wall-clock incl. operator wait; continuation 49min) | 3 tasks | 9 files |
| Phase 24 P01 | 33min | 3 tasks | 81 files |
| Phase 24 P02 | 87min | 12 tasks | 19 files |
| Phase 24 P03 | 96min | 13 tasks | 32 files |
| Phase 24 P04 | 21h20m | 11 tasks | 59 files |
| Phase 24 P05 | 7h 55m | 7 tasks | 115 files |
| Phase 24 P06 | 2h57m (wall, two agents) | 10 tasks | 82 files |
| Phase 24 P07 | 7h52m (wall, three agents) | 5 tasks | 59 files |
| Phase 24 P08 | 43min | 3 tasks | 30 files |
| Phase 24 P09 | 9h56m (wall, four agents) | 12 tasks | 76 files |
| Phase 24 P10 | 6h07m (wall, four agents) | 8 tasks | 123 files |
| Phase 24 P11 | 4h02m (wall, two agents) | 13 tasks | 113 files |
| Phase 24 P12 | 31.9h (8 sessions) | 12 tasks | 171 files |
| Phase 24 P13 | 2h 5m | 3 tasks | 29 files |
| Phase 24 P14 | 2h18m | 6 tasks | 46 files |
| Phase 24 P15 | 1h46m | 3 tasks | 62 files |
| Phase 24 P16 | 20h13m (wall, six agents) | 9 tasks | 114 files |
| Phase 25 P01 | 23min | 3 tasks | 7 files |
| Phase 25 P02 | 3min | 2 tasks | 2 files |
| Phase 25 P03 | 35min | 3 tasks | 10 files |
| Phase 25 P04 | 5 min | 2 tasks | 3 files |
| Phase 25 P05 | 5 min | 2 tasks | 6 files |
| Phase 25 P06 | 18min | 3 tasks | 17 files |
| Phase 25 P07 | 7 min | 2 tasks | 10 files |
| Phase 25 P08 | 6h41m wall (continuation 45 min) | 2 tasks | 15 files |
| Phase 25 P09 | 5min | 2 tasks | 24 files |
| Phase 25 P10 | 13min | 3 tasks | 30 files |
| Phase 25 P11 | 14 min | 2 tasks | 8 files |
| Phase 25 P12 | 13min | 3 tasks | 656 files |
| Phase 25 P13 | 57min | 2 tasks | 18 files |
| Phase 25 P14 | 14 min | 3 tasks | 17 files |
| Phase 25 P15 | 25min | 2 tasks | 18 files |
| Phase 25 P16 | 26 min | 2 tasks | 16 files |
| Phase 25 P17 | 27 min | 2 tasks | 63 files |
| Phase 25 P18 | 15min | 2 tasks | 16 files |
| Phase 25 P19 | 34 min | 3 tasks | 10 files |
| Phase 25 P20 | 35min | 2 tasks | 78 files |
| Phase 25 P21 | 58min | 2 tasks | 15 files |
| Phase 25 P22 | 90min | 3 tasks | 3 files |
| Phase 25 P23 | 14 min | 2 tasks | 8 files |
| Phase 25 P24 | 14min | 3 tasks | 42 files |
| Phase 25 P25 | 24min | 2 tasks | 13 files |
| Phase 25 P26 | 3h 50m | 3 tasks | 24 files |
| Phase 26 P01 | 14 min | 2 tasks | 7 files |
| Phase 26 P02 | 12 min | 3 tasks | 54 files |
| Phase 26 P03 | 7 min | 3 tasks | 13 files |
| Phase 26 P04 | 15min | 2 tasks | 102 files |
| Phase 26 P05 | 8min | 2 tasks | 21 files |
| Phase 26 P06 | 11min | 2 tasks | 26 files |
| Phase 26 P07 | 18min | 2 tasks | 690 files |
| Phase 26 P08 | 27 min | 2 tasks | 4 files |
| Phase 26 P09 | 14min | 3 tasks | 144 files |
| Phase 26 P10 | 16min | 2 tasks | 29 files |
| Phase 26 P11 | 26min | 3 tasks | 37 files |
| Phase 26 P12 | 22min | 2 tasks | 1 files |
| Phase 26 P14 | 4min | 1 tasks | 4 files |
| Phase 26 P13 | 22min | 3 tasks | 9 files |
| Phase 26 P15 | 12 min | 2 tasks | 12 files |
| Phase 26 P16 | 74min | 3 tasks | 3 files |
| Phase 27 P01 | 9min | 3 tasks | 11 files |
| Phase 27 P02 | 7min | 3 tasks | 6 files |
| Phase 27 P03 | 23 min | 3 tasks | 3 files |
| Phase 27 P04 | 15h (mostly checkpoint wait) | 3 tasks | 3 files |
| Phase 27 P05 | 35 min | 3 tasks | 285 files |
| Phase 27 P06 | 39min | 3 tasks | 256 files |
| Phase 27 P07 | 36 min | 3 tasks | 33 files |
| Phase 27 P08 | 17 min | 3 tasks | 22 files |
| Phase 27 P09 | 58 min | 2 tasks | 8 files |
| Phase 27 P10 | 34min | 3 tasks | 79 files |
| Phase 27 P11 | 34min | 3 tasks | 63 files |
| Phase 27 P12 | 54min | 3 tasks | 61 files |
| Phase 27 P13 | 38 min | 3 tasks | 57 files |
| Phase 27 P14 | 49 min | 3 tasks | 19 files |
| Phase 27 P15 | 35min | 3 tasks | 35 files |
| Phase 27 P16 | 39 min | 3 tasks | 46 files |
| Phase 27 P17 | 47 min | 3 tasks | 200 files |
| Phase 27 P18 | 52min | 2 tasks | 107 files |
| Phase 27 P19 | 71min | 3 tasks | 74 files |
| Phase 27 P20 | 35min | 3 tasks | 50 files |
| Phase 27 P21 | 91 min | 3 tasks | 20 files |
| Phase 27 P22 | 70min | 2 tasks | 7 files |
| Phase 27 P23 | 27 min | 3 tasks | 13 files |
| Phase 27 P24 | 4h 21m | 3 tasks | 24 files |
| Phase 27 P25 | 19 min | 3 tasks | 8 files |
| Phase 27 P26 | 2h41m | 3 tasks | 16 files |
| Phase 27 P27 | 45 min | 3 tasks | 10 files |
| Phase 27 P28 | 23min | 3 tasks | 7 files |
| Phase 27 P29 | 57min | 3 tasks | 6 files |
| Phase 27 P30 | 29min | 3 tasks | 10 files |
| Phase 27 P31 | 15 min | 3 tasks | 7 files |
| Phase 27 P32 | 30min | 3 tasks | 13 files |
| Phase 27 P33 | about 1h 40m | 3 tasks | 14 files |
| Phase 27 P34 | 1h 47m | 3 tasks | 28 files |
| Phase 27 P35 | about 15 min + close-out | 3 tasks | 2 files |

## Session

**Last session:** 2026-12-20T16:07:41.883Z
**Stopped at:** Completed 27-35-PLAN.md
**Resume file:** None

## Decisions

- [Phase 25]: 25-01: .gitattributes pins LF ('* text=auto eol=lf') with ignition/deployments/** -text; the 430 CRLF/mixed working copies were rewritten by delete-and-checkout-index (checkout-index --force skipped stat-fresh entries); all 10 Ignition files equal the 2026-12-08-2 manifest
- [Phase 25]: 25-01: revert-proof.ts buildProofFacts uses mergeAwareChain (first-parent spine, each merge preceded by its merged branch's own first-parent commits; MERGE_BASE_JUNCTION for a branch not based on the merge's first parent; octopus not expanded). AC-14 unchanged; --stage phase24 --through-wave D now RESULT PASS fail=0 (was fail=97)
- [Phase 25]: 25-01: Phase 25 closure record = set-triage.ts --id <ID> --phase 25 --outcome fixed --fix-commit <sha> --note '...' (--test-id optional); judged by d120.ts judgePhase25Fix: fix_commit a non-merge commit of frozen_at_sha..HEAD with the exact line 'Fixes: <ID>' (PROTOCOL.md section 11). AUD-OD21-001 is the first (fix_commit 6cb4be8)
- [Phase 25]: Phase 25 wave gate (gate/wave-gate.sh <W1|W2|W3|W4> <outdir> [node dir]) refuses an outdir inside the repo and forces gate_fail 1 when any recorded step failed, the suite report is unreadable or failing, or the census line is missing; optional npm scripts not yet defined are recorded with exit null
- [Phase 25]: 25-03: backup-state.ts treats a root .bot-state.json.bak as optional (ALLOWED_ABSENT: copied when a regular file, ABSENT when missing, refused when a directory/link/other); dbUpgrade's failed-backup case now removes the chain-1 Ignition journal through tempRepo.ts CHAIN1_JOURNAL_REL
- [Phase 25]: 25-03: HYG-01 sweep done: .DS_Store and .idea/ untracked (AUD-ROOT-005), .bot-state.json.bak and cookies.txt moved to crypto-snipe-bot-backups/2026-12-08-hyg01 with matching sha256; AC-23 SWEEP-UNTOUCHED from the plan's one-liner run by the orchestrator at the operator's request (before-hashes by the operator)
- [Phase 25]: 25-04: check-empty-files.sh refuses the commit when the staged listing (git diff --cached --name-only -z) fails, and skips a staged entry with no blob size (a submodule commit) as not a file
- [Phase 25]: 25-04: the check-empty-files self-test runs Git for Windows' bash located from git --exec-path, never a bare bash (System32 WSL launcher); it exits 2 if none is found
- [Phase 25]: 25-05: forkShellOnly scan (a) accepts the fallback variable name only as a string element of a top-level const DROPPED_KEYS = Object.freeze([...]) used solely as for-of delete <obj>[k]; any other use withdraws the exemption (Rule 3: the plan's required delete names the key the AC-17 guard bans)
- [Phase 25]: 25-05: hardhat.config.ts loads dotenv only when globalThis[Symbol.for('crypto-snipe-bot.rails')] is absent (existing rails state, research option (a); no marker env var, D-ROLLBACK)
- [Phase 25]: 25-06: test:fork runs scripts/run-fork-suite.ts, which fails a run with zero executed tests in node-talking fork files (FORK RUN EXECUTED ZERO TESTS) and passes a non-zero Vitest exit through; the two node-free files never count
- [Phase 25]: 25-06: every fork file that talks to the node awaits the shared requireRealMainnetGate outside any try-catch (or reaches it through forkKit prepareFork); isHardhatFork deleted; phase24/d42 gained the gate (Rule 2)
- [Phase 25]: 25-06: no console.warn in any fork test file; mandatory preconditions (ETH_FORK_RPC_URL, compiled artifact, fixture file) throw; an unpinned fixture is ctx.skip with its reason naming Phase 28
- [Phase 25]: 25-07: AUD-SCRIPTS-001 recorded fixed (phase 25, fix_commit 3653e509) in 25-07 rather than 25-08: deleting its triage test made check.ts --stage partial fail on its confirmed record; same set-triage command 25-08 runs, and a same-outcome re-run merges
- [Phase 25]: D-07 done: addLiquidity.ts and deploySepoliaTest.ts deleted (3653e509); signing census 17 sites (locked 15, unlocked 2), floor 17; OD-70 stays open for recover-sell-ladys.ts (Phase 29)
- [Phase 25]: W1 gated on run 3 (GATE_FAIL=0 at 01aac6ac; record b11dba4c). Operator Option B "fix + track it": the launcher harness waits for the force-killed tree to fully exit before the reopen (d6c01145, watchProcessTree in test/rails/spawnRailedChild.ts); AUD-DB-047 registered (S3, candidate, owner Phase 29, inferred, not reproduced, fails safe; ID skips AUD-DB-044..046 pre-assigned by 24-31-PLAN.md to WR-88/WR-89/IN-77)
- [Phase 25]: 25-09: contracts/ is a standalone Hardhat 2.26.0 package; every pin equals today's root lock version (dotenv 17.2.0 included), so the relocation installs no new code and the bytecode cannot drift (AC-35 byte-identical, 18 contracts)
- [Phase 25]: 25-09: contracts/scripts/deploy-honeypot-checker.ts keeps its import of the root logger (../../src/utils/logger) as a pure relocation; Phase 30 (Hardhat 3 rework) owns removing that cross-package import
- [Phase 25]: 25-10: the root keeps no Hardhat-family package (18 removed: @openzeppelin/contracts, 8 @nomicfoundation/*, hardhat, @typechain/*, typechain, chai, @types/chai, @types/mocha, hardhat-gas-reporter, solidity-coverage); they live only in contracts/. Root lock rewritten with npm 11.21.3: 463 entries removed, none added or changed (DEPS-04)
- [Phase 25]: 25-10: the Hardhat fork RPC cache (cache/hardhat-network-fork, gitignored) moved to contracts/cache/ rather than being deleted, so the 25-26 fork run from contracts/ uses the same cached responses as the pre-move runs; root artifacts/, cache/, typechain-types/ deleted (D-ROLLBACK)
- [Phase 25]: 25-10: CI mythril installs the root (ts-node severity gate) and contracts/ (OpenZeppelin) and caches on both lockfiles; hardhat-compile and slither install only contracts/; reports still land in the root reports/ via ../reports
- [Phase 25]: 25-11: test/.env.test keys = .env.example keys less the rails essential keys (core.cjs ESSENTIAL_ENV_KEYS, i.e. NODE_ENV, which applyEnv refuses from test/.env.test) plus TEST_ONLY_KEYS (test/helpers/testOnlyEnvKeys.ts); envExampleSync.test.ts, envExampleReadSync.test.ts and the rails selfcheck check this one rule
- [Phase 25]: 25-11: a REQUIRED_ENV_VARS entry counts as read only behind its spec.required guard, so MEV_SELL/BUY_COINBASE_BRIBE_ENABLED (required: false, read nowhere) left .env.example and test/.env.test; their registry entries stay under AUD-DB-016
- [Phase 25]: 25-11: OS, CI and test-runner keys and the red-proof CSB_MUTANT_SPEC channel are NOT_SETTINGS (never in .env.example); DELETED_ENV_KEYS keys are read only to warn and must not be listed; a your_.../YOUR_KEY placeholder is not a default, so secrets and required URLs say no default
- [Phase 25]: 25-12: knip installed at 6.55.0 (newest at execution, same maintainer and repo, no install scripts; D-12 covers knip by name) instead of the planned 6.54.0
- [Phase 25]: 25-12: the one fmt: commit is 20a90da8 (651 files incl. 42 dashboard/src; converged after a second Prettier pass on four test files); listed in .git-blame-ignore-revs (00040bdc); every later plan editing in-scope files must keep npm run format:check green
- [Phase 25]: 25-12: scripts/red-proof-conversions.ts has 14 of 67 stale find strings after formatting (12 new, 2 pre-existing) in bot.ts, config.ts, exitEngine.ts, tokenSafety.ts; left for Phase 29 HYG-03 per plan
- [Phase 25]: 25-13: the fmt: commit's break of check.ts --stage phase24 (fail=30, proven fixedBug values reflowed; the proof hash is TypeScript printer output, which keeps multi-line flags and trailing commas) is fixed by restoring each value's exact pre-fmt text under // prettier-ignore (f82d4a54), not by assertion-edit entries or a hash-function change; the 33 prettier-ignore lines in test/realpath/triage must stay, and Phase 26's TypeScript 7 upgrade must re-run check.ts --stage phase24 right after
- [Phase 25]: Plan 25-14: the pairDiscovery deletion commit cf065a54 carries Fixes: AUD-BUY-024 (SC-20, confirmed S4, exactly that module); the plan had said no finding. 25-21 should record AUD-BUY-024 fixed with the other four W3 IDs.
- [Phase 25]: Plan 25-14: exitManager's legacy timer registry (TokenTimers/timerRegistry) deleted with the three dead registrars, its only writers; it was always empty, so no armed timer stops being cleared. test/unit/tokenSafety.test.ts deleted whole (every case tested a deleted legacy function; the ...ForChain functions are tested in test/unit/safetyBank).
- [Phase 25]: 25-15: src/ has one dotenv caller, loadEnvOnce in src/env/loadEnv.ts (Symbol.for once-guard set before the VITEST gate, explicit path/override:false/quiet:true, shell wins); src/main.ts first imports src/env/loadLegacyLogOrder.ts, which holds LOG_LEVEL back (D-03), so .env LOG_LEVEL now also stays out of process.env for the whole bot process (nothing reads it after load). Scripts switch in 25-16 (legacy variant for pause/resume/db-init/db-upgrade/capture-launch/deploy-honeypot-checker; plain for preflight/audit-honeypot-checker/telegram-login/recover-sell-ladys).
- [Phase 25]: 25-16: the contracts package's two env entries (contracts/hardhat.config.ts, contracts/scripts/deploy-honeypot-checker.ts) are the one named D-11 exception: they keep their own dotenv call reading the root .env by explicit path (the shared loader resolves .env from the cwd, contracts/); CONTRACTS_ENV_ENTRIES in test/unit/env/entryEnvFirst.test.ts fails on any other dotenv caller under contracts/
- [Phase 25]: 25-16: every top-level scripts/*.ts is classified in entryEnvFirst.test.ts (ENV_ENTRIES with its D-03 variant, or ENV_FREE_SCRIPTS with a reason); an env-free script whose import closure reaches a loader module fails, and a new script fails until classified
- [Phase 25]: 25-17 (CLEAN-03): src/anti-rug/registry.ts is the anti-rug position registry state leaf (registerSingleton antiRugRegistry); exitEngine imports unregisterAntiRugPosition and armAntiRugPosition only from it, so import cycle 1 is gone (depcruise: only alphaDrop remains). The reorg restore's re-arm calls the detector's registerAntiRugPosition through bindAntiRugArm (bound as the detector's last statement); armAntiRugPosition returns the bound function's own promise, and unbound it rejects with code ANTIRUG_ARM_UNBOUND into the existing 'anti-rug NOT re-armed' alert. The registry takes no type import from lpBaseline (that would re-form a cycle under tsPreCompilationDeps).
- [Phase 25]: 25-18: import cycle 2 broken by composition-root injection; src/bot.ts passes handleNewPairForChain, handleNewV3PoolForChain and v3LiquidityGate as the required TelegramListenerOptions.alphaDropHandlers; alphaDrop.ts declares AlphaDropHandlers structurally with no ./bot import (type-only imports count); npm run check:cycles reports 0 and is a gate step from W3
- [Phase 25]: 25-19 (CLEAN-05): New-Token alerts print Honeypot check: `passed (<method>)` from the gating HoneypotResult and the skip log carries checks.honeypot {verdict, method}; the phase's single behavior: commit is 46011787 (card OD-76, D-04/D-05/D-06, Fixes: AUD-BUY-009), no recording changed; safeEvidence kept because it also feeds the arming sell tax
- [Phase 25]: 25-19: AUD-BUY-009's Phase 25 closure record (fixed, fix_commit 46011787, test_id AUD-BUY-009) is written in 25-19, not 25-21, because converting its triage test from knownBug to plain assertions made the old confirmed record fail check.ts at every stage; 25-21's set-triage run for it is a same-outcome merge
- [Phase 25]: 25-19: 25-CONTEXT.md D-05 and D-06 bullets got the date label (2026-12-08) so set-ruling.ts extracts them (it needs '- **<ID> '); no ruling word changed
- [Phase 25]: 25-20: knip.json keeps keys $schema/entry/project only (AC-56); beyond RESEARCH Pattern 4 it names, one by one, each child script or gate input that tests start or read by path (55 files knip 6.55 reported unused), so nothing is ignored and no imported fixture is hidden; src/main.ts stays declared (knip prints a non-failing redundancy hint)
- [Phase 25]: 25-20: before dropping an export, search for runtime readers knip cannot see (member access or quoted name outside the file); the one found, check-recordings-compared self-test reading COMPARED_RECORD_DIRNAME, now reads the declared constant from serializer.ts by AST
- [Phase 25]: 25-20: pino-pretty removed (A7): nothing in the code enables it; to read logs locally pipe them through npx pino-pretty (README corrected; 25-26 records it in STATE)
- [Phase 25]: 25-20: spawn-site gate fails on test/unit/env/fixtures/loadEnvProbe.ts:40 (computed require, added by 25-15, not in COMPUTED_REQUIRE_FILES and without a src-only path check); not fixed in 25-20 (SAFE-02 rails decision), recorded in deferred-items for the W3 gate (25-21) fix round
- [Phase 25]: 25-21: AUD-ANTIRUG-008's renamed proven assertion (detector.getRegisteredPositions -> registry.getRegisteredPositions, 081e7eb2) reviewed equivalent by the wave-W3 gate and recorded in 3e76550c (function moved byte-identical, same positionRegistry Map, one registry instance; four hashes recomputed at HEAD)
- [Phase 25]: 25-21: assertion-edit reviewer label accepts Phase 25 gate-waves W1-W4 (operator ruling 'Extend tools; I edit'; made by the orchestrator in 6e990fba, not by the W3 reviewer); hash match and stricter-or-equivalent rule unchanged
- [Phase 25]: 25-21: W3 gate GATE_FAIL=0 at 3e76550c on its first run (472 files, 2644/2644 untouched, recordings 158/158, census 17/floor 17 unchanged since W1, taxonomy 0, knip, check:cycles, format:check green); record gate/W3-GATE-RESULT.json (d0641741); W4 may start
- [Phase 25]: 25-22: better-sqlite3 12.8.0 -> 13.2.0 landed in its own deps commit (5fd187c8) after the 12 vs 13 comparison on copies of backup 2026-12-09: probes byte-identical (user_version 18, journal_mode wal, pause_state row 1 paused 0, chain_stop empty), both R9 reports pass and identical; live data/ files unchanged (AC-49, LIVE-DB-UNCHANGED 2026-12-10T01:12:07Z, run by the orchestrator at the operator's request, bot off)
- [Phase 25]: 25-22: the npm allowScripts warning for bufferutil, es5-ext and utf-8-validate seen at the bump is left for DEPS-03 (plan 25-25); better-sqlite3 13.2.0 has no install script, so no allowScripts entry was added
- [Phase 25]: 25-23: ethers 6.17.0 still pins ws 8.21.0 (below the 8.23.0 pong-DoS fix), so the flat overrides entry ws: $ws makes ethers share the root ws 8.23.2; the Flashbots ethers peer pin is overridden to $ethers (OD-2 interim)
- [Phase 25]: 25-23: SAFE-02 DB tripwire (test/rails/core.cjs) now recognises the better-sqlite3 13 prebuilt addon <pkg>/prebuilds/<platform>-<arch>.node; since 25-22 every railed test failed at setup (fail-closed); rail behavior otherwise unchanged (3597da58)
- [Phase 25]: 25-23: helmet 9.0.0 taken: helmet({ contentSecurityPolicy: false }) header set byte-identical before/after (12 ops); ws 8.23.2 (published 2026-12-09) taken under D-12 by-name approval after publisher/install-script check
- [Phase 25]: 25-24: Node 26.15.0 (not the planned 26.14.0) per operator ruling 2026-12-10 under D-10; the shared floor helper scripts/lib/nodeFloor.ts (major 26) replaced all 32 ABI-127 guards; db-init/db-upgrade call it right after the env loader
- [Phase 25]: 25-25: no allowScripts entry; npm 11.21.3 skips uncovered dependency install scripts (better-sqlite3 13.2.0's inferred node-gyp rebuild included), so its N-API prebuild stays in use
- [Phase 25]: 25-25: lock regenerated with peer checks on; only dev entries moved (vitest 4.1.2 forced by @vitest/coverage-v8's exact peer; vite 8.4.2 subtree in range); no runtime dependency changed
- [Phase 25]: 25-25: OD-13 card decided node-26 by D-10 via set-ruling; card names 26.15.0, the operator's choice over the planned 26.14.0
- [Phase 25]: 25-26: W4 gate GATE_FAIL=0 on Node v26.15.0 (2656/2656, recordings 158/158, census 17/floor 17, three AC-53 order checks true); operator fork run 4 passed (65 passed, 1 labelled Phase 28 skip, 0 failed, verdict untouched) and the no-trade preflight passed 7/7 untouched (25-OPERATOR-RUNS.json)
- [Phase 25]: 25-26: every fork failure in runs 1-3 was Phase 24 drift (24-12, 24-17, 24-19, 24-05/24-27 commits updated only unit/realpath pins) or shared-node order dependence; fixed test-only after read-only diagnoses and the operator's choice, no src/ change, no assertion weakened; no assertion_edits record needed (fork files, no realpath fixedBug claim touched)
- [Phase 25]: 25-26: knip.json src/main.ts entry left in place: it is listed once, the hint is redundancy with the start script, and 25-20 kept it on purpose; the hand-off's 'listed twice' premise was false, so the choice is returned to the orchestrator
- [Phase 25]: UAT test 1 (operator, 2026-12-10): the 7 behavior(25-review) commits (OD-77, OD-78) are accepted; overrides entry in 25-VERIFICATION.md (truth 4 PASSED (override), 9/10); ROADMAP goal and success criterion 1 and SPEC AC-18, AC-50, AC-55 amended to name the one planned fix plus the seven review fixes (96892f53)
- [Phase 25]: UAT test 2 (Linux CI) recorded as a deferred follow-up to the ship pull request's CI run, at the operator's choice: CI triggers only on a PR into or push to main, GSD's UAT predicate blocks a plain skip, and /gsd-ship needs verification passed first (d81f279f)
- [Phase 25]: UAT test 3 (operator, 2026-12-10, Node 26.15.0 npm by absolute path): npm audit --omit=dev found 0 vulnerabilities; npm outdated --omit=dev printed nothing (exit 0), so AC-43/AC-44 hold on a live registry read, not only the recorded runs
- [Phase 25]: phase close: audit-open refused to run on two archived v6.17 reports with pre-closed-set statuses (19 gaps_closed, verdict PASS; 20 verified, 17/17); both mapped to passed with a comment keeping the old value (c0b71d1e)
- [Phase 25]: ship (PR #5): the slither CI job could never pass. `--fail-medium` fails on the 11 medium+ findings that the Phase 18 audit dispositioned as false positives (v6.17-honeypot-checker-audit.md rows 1-8, 10, 11, 13; rows 9 and 12 went away with forceApprove), and the job runs only when contracts/** changes: once in May 2026 (failed) and next on the 25-09 move. HoneypotChecker.sol is byte-identical to main and the tool pin is unchanged, so these findings are old, not a Phase 25 regression. Operator chose "Triage file": contracts/slither.db.json holds exactly those 11 ids (made on Linux with slither-analyzer 0.11.6, the CI setup; each entry cites its audit row; Slither reads only the id) and the CI step passes --triage-database. Any new finding still fails. After any edit to the contract (Phase 30's OpenZeppelin bump and 18-REVIEW-FIX), re-disposition the findings and regenerate the file.
- [Phase 26]: 26-01: 26-VITEST-COUNT-DIFF.json holds the Vitest 4.1.2 baseline at 9bc382f3 (476 files, 2,689 tests, all passed) under the top-level key vitest4 {version, commit, totals, projects.<project>.<file>}; 26-08 adds its Vitest 5 counts beside it
- [Phase 26]: 26-02: every command script is inert on import (exported runCli() under a main guard); a fixture that loads a CLI must call runCli()
- [Phase 26]: 26-02: the script Node floor is the side-effect import scripts/lib/requireNodeFloor.ts, which names the tool from process.argv[1]; a new script that needs the floor imports it first (second after the env loader) and adds a table row
- [Phase 26]: 26-03: src/main.ts imports the bot's Node floor first (src/guards/nodeFloor.ts, 26.15.0 by major, minor and patch; pre-release and unreadable versions refused) and the env loader second
- [Phase 26]: 26-03: the two-stage shutdown is src/twoStageShutdown.ts, moved verbatim; bot.ts re-exports it and closes the database through its static import, so in-process boot tests assert shutdown.complete and exit 0
- [Phase 26]: Test children start as node <file>.ts; TS_RUNNER in test/rails/spawnRailedChild.ts is the one line that adds ts-node, and 26-10 deletes it
- [Phase 26]: spawnRailedChild refuses npx and every flag that loads code, including the underscore loader spelling and the config-file flags
- [Phase 26]: 26-05: exitTrigger Test 10 was corrected after the plan (23c32c21, D-12): it asserts the same position object reaches executeFullSell; no type error is left in test/ outside test/realpath
- [Phase 26]: 26-05: the canSnipe stubs in botWiring, pauseFlow and inclusionReconciliation compare the amount with the cap they are given, and the reservation forwards to them
- [Phase 26]: v2Dex() in test/realpath/harness narrows a scenario's DEX to V2 and throws on any other type; it imports types only (26-06)
- [Phase 26]: The capture test keeps its bigint above 2^53: the real upsert gets a wider parameter type, not a smaller value (26-06)
- [Phase 26]: 26-07: every relative specifier names its .ts file (a folder import names index.ts) and an all-types import is import type; tsconfig.bot.json and tsconfig.fork24.json are gone and tsconfig.json has noEmit
- [Phase 26]: 26-07: singleton.test.ts imports its casing aliases as literals cast to string and the spawn-site gate reads a literal through such a cast, so the gate needs no exemption
- [Phase 26]: 26-07: CI's tsconfig.bot.json type-check step (test.yml lines 110-111) fails until 26-15 removes it; do not push before that
- [Phase 26]: 26-08: W1 gate GATE_FAIL=0 at 743b8a15 on Node v26.15.0 and Vitest 5.1.2 (2700/2700 in 477 files, recordings 158/158, census 17/floor 17); every count difference from Vitest 4 (2689 in 476 files) traced to a commit; static fork count 66 cases in 19 files
- [Phase 26]: 26-08: a deleted or renamed file that was added after the audit base loses its audit ledger row in the same commit (moduleScopeDb.cjs now, duplicateLoadProbe.cjs in 26-10)
- [Phase 26]: 26-09: the root package is ES modules on plain Node; ts-node is removed with no fallback, npm start is node src/main.ts, and the bot loads by import() after the lock
- [Phase 26]: 26-09: the signing census filters its root names to src/ and scripts/ in code, because tsconfig.json now also lists test/
- [Phase 26]: 26-10: fixtures record loads with module.registerHooks through test/helpers/recordLoads.ts; what ran (not only what loaded) comes from V8 precise coverage, used by db-upgrade's floor case
- [Phase 26]: 26-10: the realpath project loads ethers as production does (no alias); installSeams hooks and checks both copies, and check:realpath-mocks refuses any resolve key on the project
- [Phase 26]: 26-11: the import smoke records better-sqlite3 opens at the native addon's Database class (as the rails wrap it), checked by its own in-memory open; replacing module.exports is invisible to ES module importers
- [Phase 26]: 26-11: check:realpath-mocks reads the seeded-dashboard config as a companion of vitest.config.ts (project realpath-seeded-dashboard, setupFiles from the repo root); the config writes root: root
- [Phase 26]: 26-12: the wave gate resolves typescript from check.ts's folder and records it as a step before the phase24 check (check.ts prints no compiler version); W2 used @typescript/typescript6 6.0.2, compiler 6.0.3
- [Phase 26]: 26-12: hardhat compile was also run with --force through the rails because the plain run said Nothing to compile; the rebuilt artifacts and typings were byte-identical
- [Phase 26]: 26-14: OD-4, OD-5 and the OD-23 target are recorded as ruled in the ROADMAP Operator Decision Index, each naming its decision, with no card files (D-19); 26-SPEC carries a note beside each text D-03..D-19 amend, the D-06/D-07 notes conditional on the Ctrl+C proof
- [Phase 26]: 26-14: REQUIREMENTS TOOL-03 and TOOL-F1 name typescript-eslint issue #10940 (D-15); 25-REVIEW IN-33 is fixed for the root by 26-09 (9137b77c) and re-owned to Phase 30 for contracts/
- [Phase 26]: 26-13: Ctrl+C proof 2026-12-15: npm fails D-06 in Git Bash (prompt before EXITING); direct node passes in Git Bash and PowerShell; D-07 applies, D-08 not needed. Start and deliberate buy are Node 26 node.exe by full path on src/main.ts, one line per shell; stop is one Ctrl+C then wait for the prompt; npm start kept in package.json but not for real runs
- [Phase 26]: 26-13: scripts/deliberate-buy.ts is no longer documented as an equivalent command; its own single-Ctrl+C stop was not part of the proof, so the docs name the direct-node line
- [Phase 26]: 26-15: CI pins every action to a 40-hex commit SHA with its tag comment (checkout v7.0.1, setup-node v7.2.0, setup-python v7.1.0, paths-filter v4.0.3, all as the plan listed), npm run check:pins blocks any other form; the token is contents: read, with pull-requests: read only on detect-contract-changes
- [Phase 26]: 26-15: ESLint 10 strictTypeChecked over src/, test/, scripts/ and dashboard/src with the OD-4 (D-09, unused directives reported as errors), OD-5 and D-10 exceptions only; npm run lint fails only on an unsound run; Phase 26 baseline 826 files, 8196 errors, 4 warnings, 0 fatal (26-LINT-BASELINE.json)
- [Phase 26]: 26-16: AC-04/AC-44 pass on the ESM bot: operator fork run 2026-12-15 had 65 passed + 1 labelled skip = 66, the static count, verdict untouched; the skip is honeypotChecker's unpinned V3 fixture (AUD-TESTI-021, Phase 28); the 7 production-sell-replay cases drive the real Flashbots strategy against the capture relay
- [Phase 26]: 26-16: D-11 closed with no findings (no finding ID, no knownBug( added, 0 behavior: commits in Phase 26), so no operator batch and no W3 gate; AC-49 keeps test/unit/ci/actionPins.test.ts:104 (asserts CI has no ts-node, NAC-02)

- [Phase 26]: phase gates 2026-12-15: 26-REVIEW (270 substantive files; 469 mechanical-only excluded) found 0 critical, 3 warning, 2 info, all fixed inline (26-REVIEW-FIX.md, 26-REVIEW-DISPOSITION.md 0 of 5 open). WR-03 went to the operator under D-11: ruling D-20 on card OD-79 "Fix now", RED 2ae9af56 then behavior(26-findings) ac5bc48d (alert, refusal and usage text name Node 26's node.exe on src/main.ts; no trading decision or recording changed). This supersedes the 26-16 line "0 behavior: commits". The W2 wave gate re-ran once at 8a213ee9 (GATE_FAIL=0, 2,709 passed, 158 recordings equal) as D-11's re-run and the regression gate; 26-VERIFICATION.md passed 11/11
- [Phase 26]: 26-REVIEW IN-01 rest (singleton.test.ts's six 'as string' alias imports, harnessCapture's widened upsertExitState binding) is recorded for Phase 28 in 26 deferred-items.md under D-12; the action-pin and realpath-config gates were hardened (WR-01 any YAML uses form, WR-02 any root resolve key)
- [Phase 27]: 27-01: OD-12 decided decompose (D-24), OD-63 typed-schema (D-25), poll-overlap card OD-80 skip-in-flight for four loops incl. WebSocket health check (D-26), all via set-ruling.ts
- [Phase 27]: 27-01: closure-record phases live in lib.ts CLOSURE_RECORD_PHASES ['25','27']; set-triage.ts --phase 27 uses the Phase 25 contract (judgePhase25Fix unchanged), PROTOCOL.md section 12
- [Phase 27]: 27-02: size counter counts a whitespace-only line inside a multi-line template as a code line (AC-11); reproduces SPEC 16 files / 29 functions
- [Phase 27]: 27-02: AC-47/AC-48 invariant baseline is 7 files / 37 tests (boot, sameBlock, identity, wsOwner, AUD-ANTIRUG-026, AUD-API-023, wsReconnectBackfill), measured at f7d80539
- [Phase 27]: 27-02: check-deps fails on any violation of any severity and on a known-violations baseline (summary.ignore > 0), NAC-4
- [Phase 27]: 27-03: check-restructure-commit resolves every literal against the judged commit's own git tree (TreeResolver over git ls-tree via resolveSpecifier), so --phase 27 re-judges early moves correctly after later moves
- [Phase 27]: 27-03: D-04 break-up after-count = the function plus the new helpers it reaches by calls; a new function no broken-up function reaches fails, closing the dropped-call bypass
- [Phase 27]: 27-03: text embedding a moved path inside longer strings (red-proof find/replace code, src('utils/x') helper calls) is a move-module manual check, hand-edited in a follow-up commit; the pure-move judge rejects it inside the move commit
- [Phase 27]: D-27: 27-PLACEMENT.md approved at the D-10 checkpoint as committed in 8a562631, unchanged; sub-rulings D-28 to D-36 take every recommended answer
- [Phase 27]: D-33: no exit/index.ts or anti-rug/index.ts; exit/exitEngine.ts and anti-rug/detector.ts stay the surfaces (overrides 27-10/27-11 wording); D-32: late-bound monitor re-arm R1 (E5) in 27-10
- [Phase 27]: D-31: nothing outside the repo starts src/main.ts; the stale dist/ question was not asked separately and is left to 27-13's plan text
- [Phase 27]: 27-05: twoStageShutdown moved to src/infra/ in 27-05 as 27-PLACEMENT.md assigns (the plan task list omitted it)
- [Phase 27]: 27-05: restructure judge drops a list's trailing comma from the token stream (kept after an array elision); a prettier rewrap of a lengthened import otherwise failed a correct pure move
- [Phase 27]: 27-05: string-embedded paths that code uses follow a move in a separate chore(27-NN) commit; test titles, diagnostic messages and env descriptions naming old paths stay as history
- [Phase 27]: 27-06: string-embedded paths the codemod cannot resolve (casing aliases, prefix-less mutant text, path probes) follow in chore commits so each probe names an existing file; descriptive text naming old paths stays as history
- [Phase 27]: 27-06: move codemod mention scan ignores case so 27-10/27-11 moves list singleton.test's ExitEngine/Detector/Registry casing aliases as manual checks
- [Phase 27]: 27-07: D-37 (operator, option A): source-graph tests see a split file as its entry module plus the modules only that group imports (sourceGraph.ts moduleGroup/moduleGroupExporting); envMatrix, envNumberScan and, under the same ruling, envExampleReadSync's import follow use it; no assertion or recording changed
- [Phase 27]: 27-07: surfaces keep the old load order (db export-from lines in old file order; chain/index.ts lists registry first; legacy.ts imports requiredEnv.ts after logger and env reader)
- [Phase 27]: 27-08: provider split follows 27-PLACEMENT.md 2.8 (ChainWsOwner whole in src/infra/providers/wsOwner.ts, getters in index.ts); src/risk/affordability.ts imports the fee market from submission/mev/gasMath.ts (matrix 6.1), not the reconciliation surface; no accessor REFACTOR was needed (D-35)
- [Phase 27]: 27-09: W1 gate passed on its third run at 7c34d47c. Runs 1 and 2 found five problems the per-commit runs could not see: a src/env/ folder prefix, the D-37 lookup in envSentinel, three surface type re-exports nothing imports, a test-helper export and one prettier wrap. Each was fixed in its own judged commit, and none changed behavior (158/158 recordings equal)
- [Phase 27]: 27-10: exit engine dissolved into 22 src/exit/ modules; src/exit/exitEngine.ts is the surface (registerSingleton plus named re-exports of all 75 old exports, no index.ts, D-33)
- [Phase 27]: 27-10 R1: the sell paths re-arm the monitor through monitorArm.ts (armResumeExitMonitor/armStartExitMonitor, EXIT_MONITOR_ARM_UNBOUND when unbound), bound by monitor.ts's last statement (E5); monitorArm extracted second because reorg and nonClosing import it
- [Phase 27]: 27-11: no src/anti-rug/index.ts (D-33); src/anti-rug/detector.ts stays the registration home and detector surface (registration, 3 kept functions, bindAntiRugArm last, named re-exports of the 11 other old exports); 14 fragments, all under 400 code lines
- [Phase 27]: 27-11: a fragment one folder deeper (signals/, checks/) gets its import declarations and lazy import() literals re-relativized to the same target; the judge normalizes references to their resolved target, so the statement hash holds (checks/antiRugGate, checks/staleData keep the db import lazy)
- [Phase 27]: 27-11: preflight moved to src/ops/preflight/index.ts and split into common, checks/{rpc,mev,checker,antiRugGate,crossEnv,staleData} and runner; index.ts is a pure barrel (risk members included); alphaDrop and telegramListener moved to detection/, newTokenAlert to execution/ (F4)
- [Phase 27]: 27-12: tests read bot.ts's members through test/helpers/botModules.ts loadBotModules() (D-29); every bot.ts split only extends its composition list; its type is a one-member intersection kept by // prettier-ignore
- [Phase 27]: 27-12: a split that drops bot.ts's last use of an import with import-time effects keeps it as a bare import at the same position (config/legacy.ts stays before the db connection); 27-13 must keep that order when bot.ts dissolves
- [Phase 27]: 27-12: enforceEntryExitAffordability is in src/execution/affordabilityGate.ts (F5, D-30); it and deliberateBuyBody import checkEntryExitAffordability from src/risk/affordability.ts
- [Phase 27]: 27-12: exports read only by tests through the bot view carry a JSDoc @public tag for knip (knip does not resolve the view's variable import())
- [Phase 27]: 27-13: D-20 ran before the entry move (the move turned mainEntry (5) red: bot.ts's refusal had to name the entry, and D-28 deletes that refusal); section 8 move order is guidance
- [Phase 27]: 27-13: the last bot.ts piece (the four orchestrator statements) moved whole to src/app/orchestrator.ts with the codemod, which rewrites the repo-root literals a split cannot re-target
- [Phase 27]: 27-13: app splits keep import-time order with bare imports at each dropped import's position; static eval order vs c2005645 still shows only the five package-only inversions
- [Phase 27]: 27-13: the import smoke keeps the bot graph (entry src/app/orchestrator.ts), not removed as the plan said
- [Phase 27]: 27-13: red-proof bot-guard-not-first retired with the guard (D-20); manifest at 16 failing rows, all pre-existing; --self-proof mechanism rows targeted the deleted guard (follow-up for HYG-03)
- [Phase 27]: 27-13: the start command is Node 26 node.exe on src/app/main.ts; README run commands follow AC-20 too
- [Phase 27]: 27-14: R-FRAGMENT is a dependency-cruiser rule (6.4), one fragment-<file> rule per split; the only cross-domain piece import admitted is risk -> submission/mev/gasMath.ts, the approved 6.1 risk-row cell and 5.1 declared exception
- [Phase 27]: 27-14: R-SIGN's import half = only the signer set imports its private pieces (fragments and .steps modules); census and dependency rules read one list, scripts/signing-census-signers.json (9 files, 15 locked sites)
- [Phase 27]: 27-14: steps fence is two rules (steps-fence, steps-fence-other-importers) because dependency-cruiser's safe-regex refuses the one-regex form; meaning unchanged (D-36)
- [Phase 27]: 27-14: AC-3 found 6 duplicate function bodies (27-14-F1..F6); each removed in its own refactor commit into the lowest shared domain (unrefDelay in infra/withTimeout.ts, refusal in dbPath.ts, lock parsers in lockShare.ts, takeoverBidOrThrow in submission/mev/takeoverBid.ts)
- [Phase 27]: 27-14: W2 gate GATE_FAIL=0 on the first run at 1c5801e8: 2712/2712, 158 recordings equal, census 17/15/17, manifest 16
- [Phase 27]: 27-15: the zod config schema (src/config/schema.ts, 13 parts under src/config/schema/) defines every setting once; ENV_NUMBER_SPECS, CHAIN_ENV_NUMBER_SPECS, ENV_RULE_KEYS and REQUIRED_SETTINGS are derived from SCHEMA_ENTRIES, and multi-key rules live once in schema/rules.ts (predicate + builder text)
- [Phase 27]: 27-15: zod field issues stay continuable (no abort): an aborted field issue makes zod skip every schema-level check; schema checks skip only when one of their own keys has an issue (refine when)
- [Phase 27]: 27-15: importing src/config/schema.ts from outside the envNumber group moves the schema modules out of the D-37 parser group that envNumberScan, envSentinel and the env matrix rely on; requiredEnv.ts reads REQUIRED_SETTINGS via the envNumber surface for that reason (27-16 must plan for it)
- [Phase 27]: 27-16: config text readers (readEnvText, readTextAssumedSet, isVitest, settingsEnv) live in src/config/envRead.ts, a piece of the env-number split re-exported by envNumber.ts, so env-matrix attribution and the parser group hold
- [Phase 27]: 27-16: process.env.X! becomes readTextAssumedSet(key), same missing-value behavior; whole-map readers get settingsEnv(), the live process.env per call
- [Phase 27]: 27-16: src/app/main.ts takes its env map from loadedEnv() in src/config/loadEnv.ts (NAC-6: nothing but floor, loader and lock before the lock); 27-19 replaces it with the config init
- [Phase 27]: 27-16: F-27-16-01 fixed: DASHBOARD_HOST, NODE_ENV and the four *_HONEYPOT_CHECKER_ADDRESS added to the schema; AC-27 check names five non-setting tool keys
- [Phase 27]: 27-17 (OD-63): ETH_RPC_URL required when eth is enabled with ALCHEMY_URL as its alias through one resolver (resolveEthRpcUrl); preflight WARNs by key name on a conflict
- [Phase 27]: 27-17 (OD-63): the boot (validateEnvVars) and the preflight settings stage judge every setting against the whole schema, text formats included; one fatal line then exit 1; no default or range changed
- [Phase 27]: 27-17 (OD-63): legacy CONFIG removed; exit settings read by src/exit/config.ts, slippage is ROUTINE_SLIPPAGE_PERCENT, the provider reads NETWORK/RPC/PRIVATE_KEY at load; env matrix lost six keys only CONFIG read
- [Phase 27]: 27-18: the database seam landed before the logger seam so each commit stays green (migrations log at a fresh test database's open)
- [Phase 27]: 27-18: the shared Vitest setup and initForTest initialize a module only when the test file's graph loaded it (worker evaluatedModules), real and unset; in-test first loads get D-14's line
- [Phase 27]: 27-18: app/main.ts imports and initializes the logger inside startBot right after the lock, before the bot's modules load; mainEntry (4) expects [logger, bot]; initDb after the module load, before the start
- [Phase 27]: 27-18: plain-Node test children are entries and call initChildLogger/initChildDb (test/rails/initChild.ts) where the module loaded or opened before
- [Phase 27]: 27-19: .env loads only in initConfig (entries call it first; load.ts and loadLegacyLogOrder.ts deleted); risk, exit and API inits with read-only stand-ins (riskConfig, exitConfig, D-16); main.ts order: floor, initConfig, args, lock, initLogger, bot import, validateBootSettings, initDb, risk, exit, API, start
- [Phase 27]: 27-19: src/infra/initErrors.ts moved to src/config/ (M1: config imports nothing in src/); the settings validation is an explicit validateEnvVars(log) call (no import-time run, no logger import; depcruise config row tightened)
- [Phase 27]: 27-19: AC-21 import-side-effect test: 217 of 217 src modules, 0 findings; AUD-API-011 fixed (package version through findRepoRoot); AUD-DB-001 fixture recognises the OD-63 validation refusal
- [Phase 27]: 27-20: every src/ timer goes through src/infra/timers.ts (named once/every/immediate/delay, globals looked up per call); the AC-40 AST ban also covers clearTimeout/clearInterval/clearImmediate so liveCount stays exact
- [Phase 27]: 27-20: shutdown order is drain -> disposeAll -> closeDb in runShutdownCleanup's closeAndExit (synchronous with exit); clearAllTimers still clears exit monitors before the drains; shutdown.grace is the one named backstop, left armed and uncounted (D-17)
- [Phase 27]: 27-20: no sell drain exists today (only in-flight-buys); none added, since disposal is synchronous with closeDb and exit and cannot starve a sell's timeout (recorded for 27-22)
- [Phase 27]: 27-21: A6 per await: MEV healthCheck gets a new RPC_TIMEOUT_MS bound; wallet getBalance and the WS head read keep the HTTP provider's existing RPC_TIMEOUT_MS transport bound (no new bound); alerts keep the notifier's bound
- [Phase 27]: 27-21: D-22 reuse is the broadcast's option only (reuseExitQuotes); GET /api/positions quotes as before; lastQuote is { pricePerToken, decimals, at } read through exitEngine.ts (rule M11)
- [Phase 27]: 27-21: the WS health check's in-flight flag is per socket generation; the AC-36 ban is type-aware and was committed failing on the broadcast as its guard's test
- [Phase 27]: D-38: restructure judge accepts exactly 040589e on test/realpath/ordering/boot.test.ts, only while its code tokens are unchanged with comments removed; rule strict everywhere else
- [Phase 27]: 27-22: three triage tests lagging OD-63's boot settings validation (AUD-ANTIRUG-038, AUD-ANTIRUG-017, AUD-BUY-006) fixed in test commits via bootRefusal / valid setup; no assertion weakened; W3 gate GATE_FAIL=0 on run 2
- [Phase 27]: D-39 (AC-15): operator approved the 27-23 money-path list unchanged (451051af) - "Approve all (Recommended)"; all 4 gray functions money-path, 31 unreachable ids accepted, 460 reachable gaps to 27-24
- [Phase 27]: 27-23 D-03 lock tokens: withNonceLock passes NonceLockHeld; tryAcquireSellLock returns SellLockHeld | null; hand-off gives SellLockHandoff.held (2404abd2)
- [Phase 27]: D-40 (operator, Accept all): 27-24 not-reachable candidates accepted; 91 ids (87 distinct) added to unreachable= in 27-MONEY-PATH.md (record 27-24-UNREACHABLE.md); submitWithReconciliation 137:8/145:8 pinned by bloxrouteStrategy.test.ts; direct-call/stand-in arms accepted as pins
- [Phase 27]: 27-25: migrateSchemaSteps split into 18 per-version helpers over two D-03 fenced siblings (dbSchema.steps.ts 1-9 + stampUserVersion, dbSchema.steps.later.ts 10-18); SQL byte-identical, schema version 18
- [Phase 27]: 27-25: a nested closure whose await already existed stays nested and is passed to extracted handlers (chainRoutes buildChainStatus); hoisting it makes the break-up judge count the await as added
- [Phase 27]: D-41 (27-26, operator 2026-12-17): a split file's own .steps modules count as part of that split; fragment-<file> rules admit the stepsOf patterns of the surface and each piece; outsiders still cannot import a piece and steps-fence is unchanged (df5b9e84)
- [Phase 27]: 27-26: scheduleConfirmBlocksGate broken up with sync, returned helpers in confirmGate.steps.ts and a per-call ConfirmGateState; the awaiting block-handler closure stays in place (awaits 5/5)
- [Phase 27]: D-42 (27-27): only the helpers that use the nonce lock (sign, replace, lend, step aside, yield) take NonceLockHeld, from currentNonceLockScope(...).held right after their own lock check; read/log/alert helpers are fenced only. Applies to 27-28..27-32.
- [Phase 27]: 27-27 break-ups: a closure whose calls were already awaited stays a closure (a one-line delegate returning its fenced helper, or nested in the one helper that calls it), so the judge await count balances; a pre-existing awaited module function is moved by a split commit first.
- [Phase 27]: 27-28: D-42 in the MEV strategies - only cancelOpenNonce (after settleOpenNonce's lock check) takes NonceLockHeld; the sendTransaction signing helpers have no lock check to follow and run unlocked in direct tests, so they are fenced, token-free and proven locked by the census
- [Phase 27]: 27-28: a signing helper takes its signer (wallet) as its own parameter, never from the per-call state object, or the census cannot key the lock (SIG-071 read unknown until fixed)
- [Phase 27]: 27-29: fullSellLocked broken up to 51 code lines with a per-call FullSellRun and ten SellLockHeld-taking steps in five fenced fullSell.steps modules; sellFinalityHandler is fence only (D-39)
- [Phase 27]: 27-29: identical withNonceLock bodies stay inline rather than sharing one body helper, which would break the D-04 await count; so no fullSell helper takes NonceLockHeld
- [Phase 27]: 27-29: a step that comes out over 120 lines is broken up in its own commit with a trailer naming that step (guardOrFallback)
- [Phase 27]: 27-30: the public fallbacks' approval and swap bodies became nonce-token helpers (op (held) => helper(...), SellLockHeld + NonceLockHeld); the partial sell's three nonce-lock bodies stayed inline in sell-lock steps
- [Phase 27]: 27-30: executePartialSell's floor, approval and requote are one step (floorAndApprove) so the live-read floor stays one local (no placeholder floor, no cast, no new throw)
- [Phase 27]: 27-31: pollExitStrategy, decideExitAttempt and recordAttemptFromChain broken up fence only (D-39), no lock token; one split commit then one break-up commit per function; formatExitReason and the ExitAttemptDecision type moved into step modules and are re-exported by their old modules
- [Phase 27]: 27-32: the deliberate buy's public-leg module is deliberateBuy.steps.publicleg.ts (lower-case part): the approved D-36 fence accepts only a lower-case <part>; the fence rule is unchanged
- [Phase 27]: 27-32: only the two withNonceLock bodies of the deliberate buy take the NonceLockHeld token (privateLegUnderLock, signPublicLeg); every other step of the four buy-side functions is fence only (D-39)
- [Phase 27]: 27-32: a contract a money-path step calls is passed as its own parameter, not through the per-call state object, so the signing census can read its ABI
- [Phase 27]: 27-32: snipe-no-public-buy-leg targets only src/execution/deliberateBuy.steps.publicleg.ts; any path to deliberateBuy.ts still reaches it
- [Phase 27]: D-43 (27-33): the three 27-24 D-13 findings are registered as AUD-API-041 (F27-API-001), AUD-BUY-069 (F27-BUY-001), AUD-TX-068 (F27-TX-001), triaged confirmed with their knownBug proofs in test/realpath/triage/<AUD-ID>.test.ts; the pin cases keep plain assertions; 27-34 rules them
- [Phase 27]: D-44..D-47 (27-34): OD-81 AUD-API-041, OD-83 AUD-TX-068 and OD-84 AUD-DB-048 fixed now, test first, each in its own behavior(27-findings) commit with a Phase 27 closure record; OD-82 AUD-BUY-069 assigned to Phase 29 (owner_phase 29)
- [Phase 27]: D-48 (27-34): H4 reproduced and fixed as AUD-BUY-070 (S2, capital LOSS, card OD-85): the buy gate refuses an EIP-1967 proxy whose own code is not proven never to SSTORE at the implementation slot or whose implementation pushes the slot constant (proxy-upgradeable-slot-write), only when nothing else refused it (D-256, fail closed)
- [Phase 27]: D-49 (27-34): the rest of the findings batch takes its recommended owner: H1, H2, H3 (D-626), shutdown sell-drain review, register phase-24 label (D-49 is the NAC-4 approval), preflight/boot chain list, BSC block time to Phase 29; cross-spawn to Phase 28; red-proof rows Phase 29 HYG-03; stale docs Phase 31; H5 no action
- [Phase 27]: 27-34: W4R gate GATE_FAIL=0 at abf54431 (517 files, 3267/3267; 152/152 recordings equal; register triage and phase24 PASS); the code the 27-35 fork run tests is final
- [Phase 27]: 27-35 (AC-50): operator fork run 2026-12-20 on final code commit 6fd2a1f6 passed (65 passed, 1 skipped, 0 failed = static 66; verdict untouched), through verify-prod-untouched --redact-fork-url; a later commit to src/, test/ or scripts/ needs a new fork run
- [Phase 27]: 27-35: 27-VALIDATION.md validated and nyquist_compliant from the SUMMARYs, the W4R gate record and the fork run, with nothing re-run (D-02)

### Blockers
None
