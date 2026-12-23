---
gsd_state_version: "1.0"
milestone: v7.0
milestone_name: Full Audit & Modernization
current_phase: 28
current_phase_name: Lint-Zero & Real-Path Test Quality
status: verifying
stopped_at: Completed 28-56-PLAN.md
last_updated: "2026-12-23T17:53:12.754Z"
last_activity: 2026-12-22
last_activity_desc: Phase 28 execution started
state_head: 5fef33a1ac191c4cafff299182583d0da606da99
progress:
  total_phases: 11
  completed_phases: 6
  total_plans: 226
  completed_plans: 226
  percent: 55
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-21 at the Phase 27 transition)

**Core value:** Reliably detect, validate, and profitably snipe new token listings across multiple EVM chains with proper risk management — never lose money to preventable bugs, race conditions, or security flaws.
**Current focus:** Phase 28 — Lint-Zero & Real-Path Test Quality

## Current Position

Phase: 28 (Lint-Zero & Real-Path Test Quality) — EXECUTING
Plan: 56 of 56
Status: Phase complete — ready for verification
Last activity: 2026-12-22 — Phase 28 execution started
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

- **Before any live start (Phase 29 owns the fixes, D-61, D-62):** AUD-TX-075 first (a second anti-rug bundle on a lent nonce is never reported to the lender; read, not proven), then AUD-TX-076, and AUD-TX-070 to AUD-TX-073 (a public send whose answer is lost releases the wallet lock). Design input from three reviews is in 27-REVIEW-FIX.md. Also Phase 29: AUD-BUY-069 (BSC only; BSC is not refused at boot), H1 to H3, the shutdown sell drain. See the Phase 27 deferred-items.md.
- **Before the next live start, operator:** run the read-only `npm run preflight`; since OD-63 a malformed setting refuses the boot. The bot now starts from `src/app/main.ts` with Node 26.15.0's node.exe by full path.
- **Phase 27 ship gate (deferred follow-up):** the branch is not pushed, so the new CI steps (dependency rules, file size, function size) have never run on Linux. Confirm every job is green on the ship pull request before merging.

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
| Phase 28 P01 | 8min | 3 tasks | 16 files |
| Phase 28 P02 | 2 sessions | 2 tasks | 2 files |
| Phase 28 P03 | 12min | 2 tasks | 25 files |
| Phase 28 P04 | 12min | 3 tasks | 8 files |
| Phase 28 P05 | 14min | 3 tasks | 25 files |
| Phase 28 P06 | 12min | 3 tasks | 15 files |
| Phase 28 P07 | 14min | 3 tasks | 7 files |
| Phase 28 P08 | 14min | 2 tasks | 5 files |
| Phase 28 P09 | 78min | 3 tasks | 25 files |
| Phase 28 P10 | 18min | 3 tasks | 46 files |
| Phase 28 P11 | 22min | 3 tasks | 115 files |
| Phase 28 P12 | 18min | 3 tasks | 62 files |
| Phase 28 P13 | 29min | 2 tasks | 15 files |
| Phase 28 P14 | 15min | 3 tasks | 6 files |
| Phase 28 P15 | 25min | 3 tasks | 15 files |
| Phase 28 P16 | 23min | 3 tasks | 20 files |
| Phase 28 P17 | 19min | 3 tasks | 14 files |
| Phase 28 P18 | 19min | 3 tasks | 15 files |
| Phase 28 P19 | 24min | 3 tasks | 16 files |
| Phase 28 P20 | 15min | 3 tasks | 23 files |
| Phase 28 P21 | 21min | 3 tasks | 14 files |
| Phase 28 P22 | 30min | 3 tasks | 16 files |
| Phase 28 P23 | 12min | 3 tasks | 14 files |
| Phase 28 P24 | 19min | 3 tasks | 16 files |
| Phase 28 P25 | 23min | 3 tasks | 12 files |
| Phase 28 P26 | 25min | 3 tasks | 14 files |
| Phase 28 P27 | 17min | 3 tasks | 16 files |
| Phase 28 P28 | 15min | 3 tasks | 13 files |
| Phase 28 P29 | 17min | 3 tasks | 17 files |
| Phase 28 P30 | 50min | 3 tasks | 42 files |
| Phase 28 P31 | 18min | 3 tasks | 16 files |
| Phase 28 P32 | 23min | 2 tasks | 13 files |
| Phase 28 P33 | 20min | 3 tasks | 27 files |
| Phase 28 P34 | 13min | 2 tasks | 2 files |
| Phase 28 P35 | 22min | 3 tasks | 18 files |
| Phase 28 P36 | 75min | 3 tasks | 15 files |
| Phase 28 P37 | 85 min | 3 tasks | 117 files |
| Phase 28 P38 | 150min | 3 tasks | 179 files |
| Phase 28 P39 | 37 min | 3 tasks | 77 files |
| Phase 28 P40 | 3h | 3 tasks | 72 files |
| Phase 28 P41 | 40min | 3 tasks | 50 files |
| Phase 28 P42 | 19min | 3 tasks | 54 files |
| Phase 28 P43 | 41m | 3 tasks | 114 files |
| Phase 28 P44 | 8m | 3 tasks | 6 files |
| Phase 28 P45 | 27 min | 2 tasks | 5 files |
| Phase 28 P46 | 6 min | 3 tasks | 10 files |
| Phase 28 P47 | 47 min | 3 tasks | 21 files |
| Phase 28 P48 | 3 min | 3 tasks | 6 files |
| Phase 28 P49 | 40 min | 3 tasks | 9 files |
| Phase 28 P50 | 29min | 3 tasks | 12 files |
| Phase 28 P51 | 3min | 3 tasks | 32 files |
| Phase 28 P52 | 46min | 3 tasks | 29 files |
| Phase 28 P53 | 40min | 3 tasks | 28 files |
| Phase 28 P54 | 21 min | 3 tasks | 12 files |
| Phase 28 P55 | 37 min | 2 tasks | 4 files |
| Phase 28 P56 | 1 min | 3 tasks | 3 files |

## Session

**Last session:** 2026-12-23T17:53:11.168Z
**Stopped at:** Completed 28-56-PLAN.md
**Resume file:** None

## Decisions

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
- [Phase 28]: 28-01: card ruling IDs recorded in 28-CONTEXT.md order (set-ruling.ts contract): OD-20 D-03..D-06,D-22; OD-23 D-18,D-23; OD-24 D-14,D-24
- [Phase 28]: 28-01: operator won't-fix records store the operator's answer in triage key ruling (free text); ruling_ref stays a reviews/<ID>.json record
- [Phase 28]: D-15 stop 1 (AC-39): proposed-plus-red-proof; 28-03 deletes 8 finished scripts; revert-proof.ts and check-knownbug-flips.ts kept in scripts/ and lint-cleaned under R1
- [Phase 28]: 28-03: hash-pinned register inputs (nac01-backup-scan.json, FIXTURES.json) keep their nac01 mention; a deleted post-base script's ledger row is removed (check.ts extra-row rule, Phase 27 precedent)
- [Phase 28]: 28-04: wave gate also runs the CI-blocking checks the Phase 27 gate lacked (check:pins, .todo ban, root-docs ban, contracts tsc), per CLAUDE.md
- [Phase 28]: 28-04: npm audit fix accepted; only change was type-coverage-core's nested minimatch 10.2.6 -> 6.2.3 (CONTEXT's choice)
- [Phase 28]: 28-05: readContract (src/infra/contractRead.ts) types every exit read from the as-const ABI text via abitype; ESLint no-deprecated off for contractRead.ts only (abitype 1.3.0 ParseAbi, ox not a dependency)
- [Phase 28]: 28-05: signing census applies the staticCall/estimateGas/populateTransaction exclusion before its computed-name check (readContract's getFunction(fn).staticCall); census unchanged at 17 sites, floor 17
- [Phase 28]: 28-06: snipeFloorV2 and privateLegFloor take the router address; the quote is read from ctx.wallet as the router Contract did (same eth_call)
- [Phase 28]: 28-06: dexListener/httpPolling left unchanged (no filters index; on/off by event name keeps listener identity)
- [Phase 28]: 28-07: parseRevert and decodeResult declare typed results via an overload over an unknown implementation (ethers has no generic for parseError/decodeFunctionResult); 28-08's CheckedInterface makes them true
- [Phase 28]: 28-07: Revert<A> includes ethers' built-in Error(string) and Panic(uint256), which parseError matches for any ABI
- [Phase 28]: 28-08 OD-20 live: readContract/decodeResult/parseRevert decode through a cached CheckedInterface; a bad answer (ContractResultError, code BAD_DATA, or ethers BAD_DATA) is logged as contract-read.bad-result and alerted once per chain:address:fn for held/buying/shared reads (re-armed by a good answer); candidate logs only; optional silent on empty, never alerts
- [Phase 28]: 28-09: the confirm-gate and V3-grace block listeners log with an op and rethrow, so an unexpected rejection still reaches the process-level handler (BOT STOPPED, controlled shutdown) as before; whether to contain() them instead is an operator behavior decision
- [Phase 28]: 28-09: the V3 pending entry keeps runTimeout beside blockHandler so the rug-event closer's watcherFailed path keeps its logTickerFailed catch
- [Phase 28]: 28-10: no-unsafe-assignment is off for src/exit/strategyMath.ts only (VolatilityTracker.fromJSON keeps stored samples as stored; a per-element check would change which rows restore)
- [Phase 28]: 28-10: approve writes go through getFunction('approve').send(...); the census still counts 17 sites
- [Phase 28]: 28-10: index-access errors already in the changed files stay with 28-12 Task 2; only lines this plan had to change were made index-clean (amountOutOf)
- [Phase 28]: 28-11: no no-control-regex exception for sanitize.ts (the rule is not on; the regex is unchanged and lints clean)
- [Phase 28]: 28-11: the one guard exception keeps errorMiddleware's _next (Express needs four parameters for an error handler); no-unused-vars argsIgnorePattern ^_next$ for that file only
- [Phase 28]: 28-11: startDexListener(ctx, dex) and handleUpgrade(wss) drop never-read parameters; 66 test call sites and AUD-API-023 updated
- [Phase 28]: 28-12: a missing V2 buy-quote element refuses through v2QuoteOut with FloorRefused('quote-zero'), same refusal and text as before
- [Phase 28]: 28-12: the exit attempt's unreachable empty decided list takes the inconclusive path (left open), never a reasonless not-landed
- [Phase 28]: 28-12: dashboard wire-data checks kept with truthful types (D-11); four dead dashboard fallbacks removed with proof (D-12)
- [Phase 28]: W1 passed under the operator's 39-file ruling at eacca1b3 (gate_fail_after_ruling 0); six run-1 defects from this wave fixed in 4c63907f..eacca1b3
- [Phase 28]: 28-14: fake-ban gate spies outside realpath may target the AC-02 list and src/infra/botLog.ts (a logger child only); other src/, ethers or @flashbots/* spies fail
- [Phase 28]: 28-14: D-10 cast rule follows calls to test-side functions returning a hand-built value and judges files under test/ only; PENDING holds 132 entries (81 fake, 51 cast-only)
- [Phase 28]: 28-15: test/unit/exitEngine.test.ts stays in the unit suite with its fakes removed (35 pure-logic cases; D-07), not moved to test/realpath as the plan named
- [Phase 28]: 28-15: exitWorker and exitWorkerRealPath merged into test/realpath/modules/exit/exitWorker.test.ts; worker queue order observed with empty-token exits on the real executor
- [Phase 28]: 28-16: AUD-EXIT-054 registered (S2, STRAND, owner phase 29): the V2 public fallback signs its swap on its approval's nonce when the approval's receipt is seen within ethers' 250 ms request cache; knownBug test test/realpath/triage/AUD-EXIT-054.test.ts
- [Phase 28]: 28-16: AUD-EXIT-054 confirmed with set-triage --phase 24 --outcome confirmed (check.ts takes phase-28 records only as fixed or operator-wont-fix; AUD-BUY-069 precedent)
- [Phase 28]: 28-17: the private attempt budget is tested on the ETH Flashbots route; with the real settle helper a passthrough send is held on its nonce and never resubmitted
- [Phase 28]: 28-17: AUD-TESTU-016's branch list is taken from executeFullSell's code (every return false of it, fullSellLocked and their steps): 21 real-path cases
- [Phase 28]: 28-18: the arm-monitoring cases drive the deliberate buy through the in-bot startup step runDeliberateBuy and read the running bot's monitor timer, exit_state poll, LP baseline, anti-rug registration and restart scan (AUD-TESTU-006)
- [Phase 28]: 28-18: the arm-monitoring landed-not-ours case uses the wallet's own transaction at the attempt's nonce, so 'arms nothing' is asserted only where nothing of the buy landed
- [Phase 28]: 28-18: noDoubleBuyReconcile gets no concurrent-trigger case: the old file had none and AUD-SCRIPTS-004's race case covers a same-token snipe during a deliberate buy
- [Phase 28]: 28-19: chainRestart's unhealthy-relay case runs on BSC (bloXroute pings its relay); the throw case is deleted because the real strategies never throw from healthCheck
- [Phase 28]: 28-19: wiring tests boot the real startMultiChainBot through test/realpath/wiring/inProcessBoot.ts and end it through the signal listeners it added
- [Phase 28]: 28-19: the periodic loops' rejecting-tick cases use the real trigger, a failing alert; the WebSocket skip case raises RPC_TIMEOUT_MS above the 36 s check interval
- [Phase 28]: 28-20: AUD-TESTU-011's sell-ceiling assertion is a real-path case (test/realpath/modules/submission/inclusionReconciliationConfig.test.ts); the unit config file cannot reach a real strategy without fakes
- [Phase 28]: 28-20: the realpath harness keeps a relay call's HTTP request headers on its RelayEntry (the X-Flashbots-Signature check)
- [Phase 28]: 28-20: AUD-TESTI-003's never-mined case asserts the replacement within PUBLIC_TX_WAIT_MS and its reconcile (Phase 24 replaces a never-mined public transaction; there is no time-out to assert)
- [Phase 28]: 28-21: dryRunTimestamp stays a unit test on the real statements; the listener's stamp is pinned by test/realpath/triage/AUD-ANTIRUG-024.test.ts
- [Phase 28]: 28-21: anti-rug evaluator cases call the real evaluateRugSignals with real ethers Log objects (no mined log, so the live subscription adds no second evaluation)
- [Phase 28]: 28-21: the anti-rug subscription lists a pair once per position on it; diagnosed harmless, not registered
- [Phase 28]: 28-22: botWiring Tests 22-26 were mocked call-order checks since 23-18, not source text; each logged as rewritten or covered by a named real-path test
- [Phase 28]: 28-22: AUD-TESTI-005 false/pending/one-dispatch-per-rug cases already on the real path (AUD-ANTIRUG-004, -003); only the exit that throws added, no duplicates
- [Phase 28]: 28-23: the chains case whose onRestart rejects passes a rejecting callback to chainRoutes (the bot's own onRestart turns every failure into a warning); AUD-TESTI-007's failed-held and second-DEX rows are one sushiswap-v2 position; api.fixtures.ts left PENDING in 28-23, not 28-41
- [Phase 28]: 28-24: AUD-API-042 (S4, owner phase 29) registered: the dashboard broadcast's bounded quotes share one JSON-RPC batch, so one quote the node never answers fails every quote batched with it (AC-37 holds); knownBug test test/realpath/triage/AUD-API-042.test.ts
- [Phase 28]: 28-24: antiRug.test.ts's 8 dashboard source checks moved unchanged to test/unit/dashboard/antiRugPushTypes.test.ts; wsPush env through the scenario overrides
- [Phase 28]: 28-25: the plan's '(paused, stopped, circuit breaker)' kill-switch checkpoints: only the pause checkpoints existed in the old file and are rewritten through the whole bot; the dashboard chain stop is pinned by triage/AUD-BUY-011, and the circuit breaker halts only anti-rug exits and deliberate buys (triage/AUD-SCRIPTS-004), never a snipe, so no case was added
- [Phase 28]: 28-25: V3 CP1 is asserted as no quote after the checkpoint line (the V3 safety bank quotes the pool before CP1); pauseCli's broadcast case merged into the pauseFlow wiring test (the harness broadcaster), no broadcaster fake in the integration file
- [Phase 28]: 28-26: the pure-function cases of the old exitMonitor file are logged as covered by test/unit/exitEngine.test.ts (the same real functions and inputs, nothing faked; D-07)
- [Phase 28]: 28-26: the plan's unknown-fails-closed check is one real-path case per handler (V2 and V3); honeypotDispatch moved to realpath (the real checker module needs the chain's provider)
- [Phase 28]: 28-27: telegramListener stays a unit test; accepted messages are observed on a real ETH chain context whose chain is stopped from the dashboard (buy.skip.chain-stopped), so no RPC request is made and no context is cast (D-10)
- [Phase 28]: 28-27: the old telegramListener multi-chain routing case is logged as covered (D-09) by harnessTelegram.test.ts and preflightInvocation.test.ts; the fake chain hosts one chain per scenario
- [Phase 28]: 28-27: over range for a uint256 limit probe is a 31-byte answer (BAD_DATA), logged with role optional and never alerted (D-06)
- [Phase 28]: 28-28: exitAffordability moved to the real path (its balance and fee reads need a chain); the preflight checks run on a scenario's chain context as a typed PreflightChain, no cast
- [Phase 28]: 28-28: rpcHealth's two wrong-chain cases covered by test/realpath/triage/AUD-TX-028.test.ts (D-09); the Flashbots false case passes a non-key mevConfig.authKey (the boot refuses a malformed FLASHBOTS_AUTH_KEY)
- [Phase 28]: 28-29: AUD-TESTU-023 closed by removing configEnvVar's database and exit-manager fakes (D-07); the exit engine case loads the real database module, so every statement it imports is real
- [Phase 28]: 28-29: the migration tests build their older database with the production steps (testDb.ts createTestDbAtVersion), run the real upgrade (runUpgradeTransaction) and the bot's own statements via openBotDbOn; 7 production-module cases merged
- [Phase 28]: 28-29: three db.test.ts P&L cases covered (D-09) by AUD-DB-002 › partial-sell-makes-exposure-negative and AUD-DB-013 › exposure-subtracts-proceeds / partial-sell-charged-full-cost
- [Phase 28]: 28-30: antiRugDetector fork test carries no vi.mock; it asserts the bot's own records (breaker trigger record, rug event status, rows) and rugs real pairs and pools built from RugPull.sol
- [Phase 28]: 28-30: honeypot fork cases assert the reasons a real funded pool gives; the three unpinned honeypot fixtures go to the 28-51 list (new mainnet data)
- [Phase 28]: 28-31: AUD-TESTQ-004 fixed by wrapping process.loadEnvFile with the fs dot-env and data checks (railLoadEnvFile), not by moving the rails' sentinel load onto it; scrub-then-load unchanged
- [Phase 28]: 28-31: the whole real-path per-test teardown runs from onTestFinished (registered in setup.ts beforeEach); stepping helpers stop on harnessState().testGeneration
- [Phase 28]: 28-32: one React copy for the dashboard render tests via resolve.dedupe ['react','react-dom'] on the unit project; the fake-ban gate allows exactly that dedupe on the unit project (src/ never loads React), realpath stays strict
- [Phase 28]: 28-32: dashboard render tests type-checked by test/unit/dashboard/tsconfig.json (dashboard compiler options), left out of the root tsconfig; npm run typecheck runs it
- [Phase 28]: 28-32: under the jsdom environment the page WebSocket opens the ws package client (jsdom's and Node's WebSocket fail: undici builds its open event with jsdom's Event); answers and pushes come from a loopback test server
- [Phase 28]: 28-33: singleton.test.ts loads casing aliases with vi.importActual('<literal>') (no cast, no TS1149, the spawn-site rail checks the literal); harnessCapture binds the 2^53+1 value through a plain UPDATE, upsertExitState gets ExitStateParams
- [Phase 28]: 28-33: AUD-TESTU-008 and AUD-TESTI-016 closed; AUDIT-FINDINGS.md renders triage and review records; test-identity.ts follows describe renames (title_path_before); all 11 R16 carried items settled
- [Phase 28]: 28-33: spawn-site rail green (riskRows/risk/trades exec receivers); antiRugPushTypes reads no dashboard source (type-level checks plus pushes through the real WebSocketProvider)
- [Phase 28]: 28-34: W2 gate passed on the first run at f6a4c45f (3112/3112 tests, 152/152 recordings, census 17); 48 cast-only PENDING files left for W3
- [Phase 28]: 28-35: scripts/ index reads go through scripts/lib/must.ts (twin of test/helpers/must.ts); a missing value throws naming it, never a default
- [Phase 28]: 28-35: SQLite integer reads in check-real-db-migration typed number | bigint, Number() kept; truly unknown values (cells, chain reads, parsed JSON) pass through unknown-typed helpers
- [Phase 28]: 28-36: validateProofRecord, classifyRun and RunResult.report take unknown instead of any (callers unchanged); untrusted JSON in scripts/ is read through field/asArray helpers
- [Phase 28]: 28-36: recover-sell-ladys contract calls go through getFunction(name) (the proxy's own resolution); reads checked as bigint before signing, sends via .send
- [Phase 28]: 28-37: fixedBug correct/actual text is never edited for lint; a hit there gets an eslint-disable-next-line naming PROTOCOL.md section 10 (printer hash strips comments)
- [Phase 28]: 28-37: four index reads inside fixedBug actual values (AUD-ANTIRUG-001:161, -005:103, AUD-BUY-030:311, -057:55) stay for 28-43 (assertion-edit record needed)
- [Phase 28]: 28-37: no-unnecessary-type-assertion autofix is judged without noUncheckedIndexedAccess; re-run the flag typecheck after it and use must() where the flag needs the assertion
- [Phase 28]: 28-38: railed child fixtures build a real ChainContext (buildChainRegistry + createChainContext, HTTP side only, fixtures/childChainContext.ts) instead of a hand-built object cast to never
- [Phase 28]: 28-38: fixedBug proof text stays byte-identical; index reads in it are made clean by typing the variable outside the call (tuple, length-typed union, undefined-accepting helper); lint hits in it get a rule-named disable
- [Phase 28]: 28-38: fixtures/scriptsStatic.ts mirrors the signing census's getFunction('m')(...) and .send forms (28-36 moved recover-sell-ladys to them; AUD-SCRIPTS-002 was failing)
- [Phase 28]: 28-39: globalRejectionChild's dashboard client is a real ws WebSocket built as ws's server builds one (no connection), its send printing BROADCAST synchronously; buyKillChild's forwarded axios answer is an AxiosResponse literal
- [Phase 28]: 28-39: fixedBug proof text stays byte-identical (ordering/boot AUD-BUY-038 keeps its ! under a named disable); the 4 triage index lines in proof text remain for 28-41
- [Phase 28]: 28-40: test/unit stand-in casts replaced by real values (real chain context, real JsonRpcProvider on test/helpers/loopbackRpc.ts, or the real-path harness); 14 cases needing a signing wallet or fee market moved to test/realpath/modules/
- [Phase 28]: 28-40: AUD-TX-077 (S4, owner phase 29) registered: decodeReceipt's null-gas-price guard never fires through ethers (a missing gas price reads 0n); knownBug test test/realpath/triage/AUD-TX-077.test.ts
- [Phase 28]: 28-41: botModules imports each module by a literal import() and types its live view as the intersection of the namespaces, checked against BotModules (the cast-only PENDING entry removed; the PENDING map is empty)
- [Phase 28]: 28-41: AUD-BUY-030's computed-index proof line carries @ts-ignore TS2532 with its reason (an @ts-expect-error would be unused until the 28-42 flip); the other three proof lines are typed outside the proof (byLength, a non-empty opEntries); phase24 hashes unchanged
- [Phase 28]: 28-42: blockTimeMs/confirmDepth fallbacks (19 sites) removed on the proof of src/chain/registry.ts:308/348/350; txSettle.ts:104 keeps its 12_000 (bloXroute/passthrough pass a chain whose blockTimeMs can be undefined)
- [Phase 28]: 28-42: a guard the cond rule flags keeps its code and reads through src/infra/guardReads.ts (mayBeMissing, asUnknown, readNow); database-read values keep their guard, D-12 removals only where one JS line computes the value; no config exception
- [Phase 28]: 28-43: scripts/ and test/ import src/infra/guardReads.ts (no twin); the fork config closure may not reach src/, so test/fork/setup.ts keeps a rule-named disable comment
- [Phase 28]: 28-43: lint-report exits 1 on any lint error or warning and 2 on an unsound run (was 1); CI step Lint (QUAL-01, CI-01 part moved from Phase 31) blocks; lefthook lints staged files
- [Phase 28]: 28-43: fixedBug proof lines with a condition hit keep their text and carry a rule-named disable comment (6 lines in 5 files); phase24 check PASS
- [Phase 28]: 28-44: test/ type coverage includes the four dashboard render tests checked by test/unit/dashboard/tsconfig.json
- [Phase 28]: 28-44: type-coverage floors src 99.3, test 99.5, scripts 99.5, dashboard/src 99.6; a missing floors file fails the gate (exit 2)
- [Phase 28]: 28-45: W3 gate passes at 61f46eb1; the two AUD-SCRIPTS-002 census rows name the .send call form (same sites, floor 17 unchanged)
- [Phase 28]: 28-46: the minimum-output property asserts the documented refusal at 0% and 100% slippage (floorFromQuote allows 1 to 9999 bps), not the plan text 'slippage 0 gives the quote'
- [Phase 28]: 28-46: AUD-DB-052 (S4, owner phase 29): a native amount above its maximum by less than a number can hold is accepted; found by the env parser property, asserted by its knownBug test
- [Phase 28]: 28-47: Stryker's timeoutMS is 60000 in every module file; at the default 5000, 20 changes no test noticed were counted as detected by timeout
- [Phase 28]: 28-47: the Stryker runs set CI=1, so the property tests use their fixed seed and the results can be repeated
- [Phase 28]: 28-47: alert wording and log ops count as 'needs a test'; wording of thrown errors, log messages and timeout labels is 'cannot matter'
- [Phase 28]: 28-48: a listed case can catch a change that Stryker reports as survived when an earlier case already loaded the module; a static import of the module in a listed unit file makes Stryker run every listed case for it
- [Phase 28]: 28-49: final mutation scores minOut 88.33, amounts 90.08, affordability 98.48, gasMath 92.70, strategyMath 98.33, sellFloor 92.82; every remaining survivor has a written reason in 28-MUTATION.md
- [Phase 28]: 28-49: fee-market reads the real-path fake node cannot answer (negative or non-numeric gas price, no head block) are unit cases on a real JsonRpcProvider over the loopback node
- [Phase 28]: 28-50: the coverage gate judges branch arms per money-path area from one merged report, matches branches to the source by type and order, and counts a file listed under two letter cases once
- [Phase 28]: 28-50: measured branch coverage is buy 80.89, exit 88.80, anti-rug 75.26, nonce 81.99, submission 89.39 percent; 353 of 771 uncovered arms are reachable, 418 are proposed unreachable for the operator (28-51)
- [Phase 28]: D-25 (operator, 2026-12-22): 396 of 418 proposed unreachable arms are approved; 22 (failed rug-watcher block listener, wallet-lock guards) are tested in 28-53
- [Phase 28]: D-25 (operator, 2026-12-22): AUD-TESTQ-005 to -029 and AUD-SECRET-002 are won't-fix; IN-95 keeps both names; 28-54 fixes AUD-ROOT-002, AUD-REAUDIT-003 and AUD-REAUDIT-004
- [Phase 28]: 28-52: 8 of the 179 reachable buy and exit rows cannot be run by any real path; marked not reached in 28-COVERAGE.md for the operator, not added to the approved list
- [Phase 28]: 28-52: the suspected S3 of 28-50 is confirmed and registered as AUD-EXIT-057 (owner phase 29)
- [Phase 28]: 28-53: 13 of the 196 reachable anti-rug, nonce and submission rows cannot be run by any real path; marked not reached in 28-COVERAGE.md, waiting for the operator, not on the approved list
- [Phase 28]: 28-53: seven approved unreachable arms are covered by new tests; their entries left scripts/coverage-unreachable.json (389 stay)
- [Phase 28]: 28-53: AUD-BUY-074 and AUD-ANTIRUG-047 graded S2 STRAND, AUD-ANTIRUG-048 S3; owner phase 29
- [Phase 28]: 28-54: coverage floors stored by D-18 (buy 99, exit 99, anti-rug 98, nonce 100, submission 99), keyed by area folder and judged by one blocking CI step on one coverage run
- [Phase 28]: 28-54: each CI suite step writes its coverage report to its own folder, because Vitest empties the reports directory at a run's start and would delete the earlier blobs
- [Phase 28]: 28-54: the spawn-site gate bans process.getBuiltinModule and accepts a railsEntry other than 'preload' only in the two rail proof test files (D-25)
- [Phase 28]: 28-55: W4 gate passed on its second run (3362 tests, 152 recordings, five coverage floors); run 1 failed on a timing-dependent logger test, fixed in the test with unchanged assertions
- [Phase 28]: 28-56: the fork run is compared with 54 expected cases, not the static 51: two for loops run 3 more cases than the static method counts; the static count stays as it is

### Blockers
None
