# Roadmap: Crypto Snipe Bot

## Overview

Production-ready multi-chain MEV sniper bot with Uniswap V2/V3 support,
intelligent exit strategies, portfolio risk management, on-chain honeypot
detection, anti-rug runtime monitoring, SQLite audit trail, and a real-time web
dashboard across ETH, BSC, Base, and Arbitrum. Live-proven on Ethereum mainnet.

v7.0 (in progress) rebuilds the foundations without changing trading behavior
except by explicit operator decision. It protects state first, audits read-only,
locks behavior with real-path characterization, and fixes capital-safety bugs on
the current layout. It then modernizes toolchain, structure, code quality, tests,
contracts tooling, and CI in behavior-neutral steps, redeploys the hardened ETH
checker, and re-proves the bot live before it trades again.

## Milestones

- ✅ **v6.16 Production-Ready Multi-Chain MEV Sniper** — Phases 1–16 (shipped 2026-04-14) — [archive](milestones/v6.16-ROADMAP.md)
- ✅ **v6.17 Defensive Hardening for Live Mainnet** — Phases 17–21 + 21.1/21.2/21.3 (shipped 2026-05-29, ETH-first) — [archive](milestones/v6.17-ROADMAP.md)
- 🚧 **v7.0 Full Audit & Modernization** — Phases 22–32 (in progress)

## Phases

<details>
<summary>✅ v6.16 Production-Ready Multi-Chain MEV Sniper (Phases 1–16) — SHIPPED 2026-04-14</summary>

- [x] Phase 1: Bug Fixes & Hardening (4/4)
- [x] Phase 2: ethers v6 Migration (2/2)
- [x] Phase 3: SQLite Storage & Code Quality (4/4)
- [x] Phase 4: Multi-Chain Architecture (5/5)
- [x] Phase 5: Uniswap V3 Integration (4/4)
- [x] Phase 6: Risk Management (2/2)
- [x] Phase 7: Smart Exit Strategies (4/4)
- [x] Phase 8: Monitoring & Web Dashboard (6/6)
- [x] Phase 9: Testing Infrastructure (5/5)
- [x] Phase 10: partial_sell Revenue Fix (2/2)
- [x] Phase 11: Dashboard Accuracy & Bot Wiring (7/7)
- [x] Phase 12: Integration Gap Fixes (3/3)
- [x] Phase 13: Config Env-Var Correctness (1/1)
- [x] Phase 14: Sell Revenue Receipt Decoding (2/2)
- [x] Phase 15: Chain-Scoped Dedup & Dashboard Env (2/2)
- [x] Phase 16: Dashboard Type Alignment & Dead Code Cleanup (2/2)

Full archive: [milestones/v6.16-ROADMAP.md](milestones/v6.16-ROADMAP.md)

</details>

<details>
<summary>✅ v6.17 Defensive Hardening for Live Mainnet (Phases 17–21 + 21.1/21.2/21.3) — SHIPPED 2026-05-29 (ETH-first)</summary>

- [x] Phase 17: Tech Debt Cleanup & Audit Baseline (3/3) — completed 2026-04-30
- [~] Phase 18: Honeypot Detection Rebuild (10/11) — 18-08 (BSC/Base/Arb deploy → HONEY-04) deferred to next milestone
- [x] Phase 19: Anti-Rug Runtime Monitoring (10/10) — completed 2026-05-24
- [x] Phase 20: Going-Live Ops Hardening (12/12) — completed 2026-05-26
- [x] Phase 21: Exit-Engine Live-Runtime Hardening (8/8) — completed 2026-05-29 (live real-capital roundtrip closed all 6 deferred v6.16 items)
- [x] Phase 21.1: V3-Buy Tax-Gate + Flashbots Inclusion Fix (6/6) — completed 2026-05-27
- [x] Phase 21.2: Calm-Gas Sell Inclusion + Exit-Engine Robustness (13/13) — completed 2026-05-28
- [x] Phase 21.3: Buy-Leg Calm-Gas Flashbots Inclusion + Guaranteed-Inclusion Fallback (7/7) — completed 2026-05-29

**Result:** 69 plans complete · 68/70 requirements satisfied · 1 deferred (HONEY-04) · 1 partial-deferred (ANTIRUG-15). Capital-safety blocker INT-NONCE-SELL fixed inline at close.

Full archive: [milestones/v6.17-ROADMAP.md](milestones/v6.17-ROADMAP.md) · Live-capture evidence: [milestones/v6.17-VERIFICATION-EVIDENCE.md](milestones/v6.17-VERIFICATION-EVIDENCE.md)

</details>

### 🚧 v7.0 Full Audit & Modernization (In Progress)

**Milestone Goal:** Bring the codebase up to a modern quality bar: a fresh-eyes adversarial audit, then deep cleanup of structure, bugs, code quality, tests, dependencies, tooling, and CI. Trading behavior changes only by explicit operator decision. The milestone ends by redeploying the hardened ETH `HoneypotChecker` and re-proving the bot with a live mainnet roundtrip before it trades again.

**Milestone contract:** The bot stays OFF until Phase 32 passes. `ENABLED_CHAINS=eth` does not change, so BSC/Base/Arb stay fail-closed (HONEY-04 and ANTIRUG-15 are deferred). Trading behavior is preserved by default. Any behavior change lands as a `behavior:` commit that cites an operator decision ID. Capital findings follow D-STOP-THE-LINE. Requirements: [REQUIREMENTS.md](REQUIREMENTS.md) (100). Research: [research/SUMMARY.md](research/SUMMARY.md).

**Phase numbering:** Continues from v6.17, which ended at 21.3. Integer phases 22–32 are planned. Decimal phases (e.g. 24.1) are reserved for D-STOP-THE-LINE insertions and run between their integers.

**Where risk isolation lives:** Inside each phase, at the plan, commit, and wave level, not the phase level. Each phase runs several sequenced waves and plans, and between waves there is a verification gate: the full suite, a zero decision-trace diff (or a cited `behavior:` change), and the signing-site census. The isolation rules are:
- every fix is RED→GREEN
- moves are pure-move commits
- dependency bumps are one major per commit
- formatting is one isolated `fmt:` commit
- the relay-client swap and the mainnet deploy each get their own wave

Config granularity `fine` applies to plan sizing, not phase count.

**Ordering spine:**
1. Protect state, then the read-only audit (22)
2. Real-path safety net (23)
3. Capital fixes on the current layout (24)
4. Behavior-neutral cleanup, contracts isolation, and dependencies (25)
5. Toolchain and ESM (26)
6. Restructure leaves-first with `bot.ts` dissolved last, plus runtime seams (27)
7. Lint-zero and real-path test quality (28)
8. S2–S4 closure, relay client, and dashboard/scripts (29)
9. Hardhat 3 and the ETH checker redeploy (30)
10. Blocking CI and docs (31)
11. Live re-entry gate (32)

**Carried-forward conventions.** Cite these by name in every plan where they apply; the plan-phase decision-coverage gate blocks on any that go uncited.
- **D-STOP-THE-LINE**: a confirmed capital-safety (S0/S1) finding is never fixed in flight and never auto-deferred. It is re-surfaced to the operator and may spawn a decimal phase. This holds in every phase, not only Phase 24.
- **D-NONCE-AUTHORITY-ALL**: every signing path (buys, sells, approvals, anti-rug, fallbacks, scripts) goes through the per-wallet `withNonceLock` authority, never ethers `NonceManager`. The signing-site census (`>= N`) is the standing proof.
- **D-EVIDENCE-BAR**: a fork or unit pass never closes a live claim. Live items need resolvable on-chain artifacts (tx hash, DB row, pino excerpt).
- **D-ROLLBACK**: no escape-hatch or legacy fallback flags. A replaced or broken path is deleted outright. A revert is a git revert, not a runtime toggle.
- **D-FORK-REHEARSAL**: money-path changes are fork-rehearsed before live use. A fork has no Flashbots relay, so it proves the surrounding wiring, not private inclusion.
- **D-TEST-BOTH**: observable-effect rigor on real paths. Never mock the mechanism under test, and no hollow assertions.
- **D-ENV-EXAMPLE [USER-BINDING]**: every new env var lands in `.env.example` with a default and a one-line description.
- **D-ALERTS**: structured pino (dotted `op` fields) plus Telegram on every ceiling-hit, fallback, fail-clean, and escalation, each with a remediation pointer.
- **High-stakes-ops protocol** (Phases 30 and 32): testnet rehearsal first, step-by-step verification, and address checks at every step.

- [x] **Phase 22: Safety Rails & Audit** - Back up Ignition state and the live DB first, wall tests off from production, then a read-only audit with findings register and decision cards (completed 2026-11-09)
- [x] **Phase 23: Test Safety Net (Harness, Triage, Characterization)** - Real-path harness, all 28 candidates proven RED or NOT-A-BUG, golden-master trace and commit-taxonomy check (completed 2026-11-12)
- [x] **Phase 24: Capital-Safety Fixes** - Every confirmed S0/S1 fixed on the current layout with RED→GREEN real-path proof: nonce/containment, buy path, exit/anti-rug (completed 2026-12-08)
- [x] **Phase 25: Behavior-Neutral Cleanup & Dependencies** - Line endings and Prettier, dead code and cycles out, contracts package on Hardhat 2, all runtime deps at latest with 0 prod vulns (completed 2026-12-10)
- [x] **Phase 26: Toolchain & ESM** - Vitest 5, ESLint 10 config, nodenext tsconfigs, SHA-pinned Node 26 CI, ESM under Node type stripping, TS 7 gate (completed 2026-12-14)
- [x] **Phase 27: Domain Restructure & Runtime Seams** - Domain layout with `bot.ts` dissolved last, 400-line gate, dependency-cruiser rules, side-effect-free imports, single config module (completed 2026-12-21)
- [x] **Phase 28: Lint-Zero & Real-Path Test Quality** - `strictTypeChecked` at zero, typed bindings, mechanism mocks rewritten and banned, property tests, money-path coverage floors (completed 2026-12-23)
- [ ] **Phase 29: Remaining Findings, Relay Client & Dashboard** - S2–S4 findings closed, in-repo Flashbots relay client, dashboard upgrade and hardening, operator scripts audit
- [ ] **Phase 30: Hardhat 3 & ETH Checker Redeploy** - Hardhat 3 toolchain, then the hardened checker: Sepolia rehearsal, mainnet deploy, verify, re-audit, read-only validation, config switch
- [ ] **Phase 31: Blocking CI Gates & Docs** - Every gate blocking at a zero baseline, supply-chain guards, architecture doc, ADRs, cold-start README, CI-checked runbook
- [ ] **Phase 32: Re-Entry Gate (Fork Rehearsal & Live ETH Roundtrip)** - Final fork rehearsal, clean re-entry pre-flight, one small real-capital roundtrip with on-chain artifacts

## Phase Details

### Phase 22: Safety Rails & Audit
**Goal**: Irreplaceable state is backed up and verifiable, and no test, tool, or second process can reach production state (live DB, real `.env`, network, Telegram, wallet). Then every area of the codebase is audited read-only, working from the code itself rather than prior VERIFICATION docs. The audit yields a findings register, a bug-class sweep, a thresholds inventory, and an operator decision card for every behavior-changing recommendation.
**Depends on**: Nothing (first v7.0 phase; v6.17 ended at Phase 21.3)
**Requirements**: SAFE-01, SAFE-02, SAFE-03, SAFE-04, SAFE-05, SAFE-06, SAFE-07, AUDIT-01, AUDIT-03, AUDIT-04, AUDIT-05
**Success Criteria** (what must be TRUE):
  1. An out-of-repo backup exists, taken before any `npm install`, Hardhat invocation, sweep, or relocation. It holds `ignition/deployments/` (including the gitignored `journal.jsonl` and per-future artifacts) and `data/` (`bot.db` + `-wal` + `-shm` together, or checkpoint + `db.backup()`), with a hash manifest that re-verifies. `ignition/deployments/` is then tracked in git, and the committed files hash-match the backup (OD-21).
  2. A full test run leaves the `data/bot.db` checksum and mtime unchanged, sends no Telegram message, and makes no outbound network call. Each of the following is RED-proven by a test that fails when it is removed, all without booting `src/bot.ts`:
     - the test-isolation rails
     - the duplicate-singleton guard (including a Windows path-casing alias)
     - the single-instance process lock
     - the newer-schema and refuse-to-create DB guards
     - the `vi.mock` path gate
  3. A re-runnable capture script commits the before-baselines: `npm ls`, `npm audit`, ESLint counts by rule and file, per-project test counts (taken only once the rails are in place), the coverage file list, and the `bot.db` checksum. The same script produces the after-baselines at milestone close.
  4. `AUDIT-FINDINGS.md` covers `src/`, `dashboard/`, `test/`, `scripts/`, and contracts tooling. Every entry, including all 28 research candidates, has severity S0–S4, a capital-impact class, evidence, a filled "sibling sites checked" field, and a lifecycle status. The 20-class bug sweep is recorded, including a one-time full-history secret scan. So is the thresholds/magic-number inventory, including the OD-25 risk defaults. The audit wave changed no source file.
  5. `OPERATOR-DECISIONS.md` holds an ID'd card (options, recommendation, behavior impact) for every behavior-changing recommendation. The capital-area cards (OD-6, OD-11, OD-14 to OD-18) are batched by area for ruling in the Phase 24 discussion.
**Waves**:
  - Wave 1: SAFE-01 backup with hash manifest, the very first action of the milestone; then track `ignition/deployments/` in git (OD-21).
  - Wave 2: test-isolation rails, `Symbol.for` singleton guards + `forceConsistentCasingInFileNames`, single-instance process lock, DB version and refuse-to-create guards, the `vi.mock` path gate; then baseline capture.
  - Wave 3: read-only audit by area, which may start once Wave 1 verifies: findings register, bug-class sweep with the full-history secret scan, thresholds inventory, decision cards.
**Conventions**: D-STOP-THE-LINE (any candidate that reads as S0/S1, or a rail finding such as evidence that tests already mutated the live DB, is re-surfaced to the operator at once and never filed-and-deferred); D-NONCE-AUTHORITY-ALL (the singleton guards and the process lock keep one nonce authority per wallet; the sweep includes a census of every signing call site, scripts included).
**Operator decisions**: OD-21 during Wave 1, after the backup verifies. This phase produces the cards for OD-6, OD-9, OD-10, OD-11, OD-14 to OD-18, OD-25, and any new ones.
**Research flag**: Yes for the audit wave (per-area deep reading; ethers v6 `getFeeData` base-fee derivation and `wait()` error semantics such as `TRANSACTION_REPLACED`/`repriced`). The rail mechanics are already specified.
**Plans**: 29/29 plans complete in 13 execution waves (rails plans run one per wave; audit plans run in parallel with them)

Plans:
**Wave 1**
- [x] 22-01-PLAN.md — SAFE-01 local backup: backup-state.ts with fixture self-check, verified dated backup + archive, phase-start SHA

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 22-02-PLAN.md — betterleaks v1.10.0 provenance (operator check), D-22 exact-value checker, secret scan of the backup
- [x] 22-04-PLAN.md — audit register tooling (PROTOCOL, slices, check/render) and the D-23 pre-phase records, OD-21 card
- [x] 22-05-PLAN.md — SAFE-02 setup-layer rails (one CommonJS module), sentinel env with fork-mode shell keys, vitest wiring, npm test re-scope (no Vitest run)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 22-03-PLAN.md — operator exact-value check, Google Drive/USB decision (one-way), download-back verify → SAFE-01 VALID
- [x] 22-06-PLAN.md — forensic two-image report on a backup copy of the live DB; register and escalate test-origin rows

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 22-07-PLAN.md — OD-21: commit ignition/deployments, blob hashes equal the manifest, scoped ignore rules
- [x] 22-08-PLAN.md — first railed Vitest run: verify-prod-untouched wrapper, spawnRailedChild, setup-layer rail tests + RED proofs
- [x] 22-17-PLAN.md — audit BUY/detection slice (RC-01/02/04/05/09/16/20/24, OD-6/15/16)
- [x] 22-18-PLAN.md — audit EXIT slice (RC-03/07/08/15/21, OD-14)
- [x] 22-19-PLAN.md — audit ANTIRUG slice (RC-13, OD-9)
- [x] 22-20-PLAN.md — audit nonce/MEV/tx slice (RC-10/11/17/18/22/26, OD-17)
- [x] 22-21-PLAN.md — audit DB/risk/config slice (RC-06/14/23/25, OD-10/18/25)
- [x] 22-22-PLAN.md — audit dashboard API and dashboard (RC-12, OD-11)
- [x] 22-23-PLAN.md — audit test/unit with per-file quality labels (D-20)
- [x] 22-24-PLAN.md — audit integration/fork tests, helpers, fixtures (RC-28)
- [x] 22-25-PLAN.md — audit scripts, contracts tooling and root configs (RC-27, out-of-process signers)
- [x] 22-26-PLAN.md — full-history secret scan and signing-site census (N)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 22-09-PLAN.md — SAFE-05 DB guards: repo-root anchoring, VITEST src tripwire, read-only version probe, refuse-to-create, npm run db:init
- [x] 22-27-PLAN.md — codex/agy code-only second opinion on the money slices (operator one-way decision) + union merge

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 22-10-PLAN.md — notifier refusal via the catch path (D-04 amended) and VITEST-gated dotenv sites, with RED proofs
- [x] 22-28-PLAN.md — consolidation: RC map, duplicates, 20x5 matrix, thresholds, OD-26+ numbering, rendered register

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 22-11-PLAN.md — spawn sites onto spawnRailedChild, AST spawn gate, shell-only fork RPC resolver in globalSetup and every fork worker

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 22-12-PLAN.md — SAFE-03 duplicate-load guards (epoch registry) on the four singletons + casing flag in every tsconfig

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 22-13-PLAN.md — SAFE-04 process lock (pinned SQLite exclusive lock), src/main.ts entry, bot.ts refusal, start-command docs

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 22-14-PLAN.md — SAFE-06 vi.mock specifier gate (TS AST) + CI step

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 22-15-PLAN.md — full railed npm test green with recorded edits; AC-19 proof; RED-proof index

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 22-16-PLAN.md — SAFE-07 capture-baselines.ts (isolated pre-rail export) and committed before-baselines

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 22-29-PLAN.md — re-audit of rail diffs, new-file ledger, phase-end NAC and Ignition checks, fork obligations, final check and render

**Cross-cutting constraints:** <!-- gsd:generated -->
- D-21: Node 22.16.0 for every command
- AC-33 / NAC-13: commits change nothing outside .planning/ and fix nothing
- D-16: immediate-tier items stop at once; S1 entries are presented together at the area checkpoint; AC-33 / NAC-13: nothing outside .planning/ changes and nothing is fixed
- P9 anti-anchoring: evidence only from code at audit_base_sha or command output

### Phase 23: Test Safety Net (Harness, Triage, Characterization)
**Goal**: A real-path test harness exists, and every research candidate has been proven (RED) or disproven (NOT-A-BUG) on it. Current trading behavior, known bugs included and tagged, is then locked by a golden-master decision trace. From then on, every mechanical commit is provably behavior-neutral, and every behavior change can be traced to a decision. The phase is test-only: no change to `src/` behavior.
**Depends on**: Phase 22
**Requirements**: CHAR-01, CHAR-02, CHAR-03, CHAR-04, CHAR-05, CHAR-06, AUDIT-02, AUDIT-06
**Success Criteria** (what must be TRUE):
  1. Harness tests run real ethers (encoding, signing, receipt decoding) against a fake JSON-RPC transport and a real in-memory SQLite DB built by the real migrations, under a fixed clock. Only the logger, notifier, broadcaster, relay HTTP, and clock are mocked, and a check enforces that. Migration golden tests run v0→v7 and v4→v7, and the test DB helper uses the real migrations, so the hand-duplicated `user_version = 4` schema is gone.
  2. Each of the 28 candidates is either `confirmed`, backed by a committed RED real-path test (marked expected-fail until its fix lands) or a fork script, or `NOT-A-BUG` with evidence. Every confirmed S0/S1 has been re-surfaced to the operator with its RED evidence before Phase 24.
  3. A golden-master decision trace is captured: `op` logs, submitted tx requests and calldata including relay request bodies, and DB writes. It covers V2 and V3 buys, every exit type, the risk gate, and fee/gas computation. Confirmed-bug behavior is tagged `SUSPECT(<finding-id>)`, never `KEEP`. An env-matrix snapshot covers `{unset, '', '0', 'abc', valid}` for config and chain-registry parsing.
  4. Tests pin boot/resume/arm ordering, listener counts, same-block ordering, and singleton identity. A signing-site census asserts that every signing path goes through `withNonceLock`, with a positive `>= N` count. Source-text tests are converted to path-agnostic behavioral checks.
  5. A commit check fails any `refactor:`/`lint:`/`fmt:`/`deps:` commit that changes the decision trace, and any `behavior:` commit without a decision ID. Both cases are demonstrated against deliberately violating commits.
**Waves** (execution waves, as numbered in the plan list below):
  - Waves 1-4: harness, real-migration test DB, migration golden tests, known-bug marker, mock-list gate and register checker.
  - Waves 5-6: candidate triage (RED or NOT-A-BUG), then re-surfacing of confirmed S0/S1 to the operator.
  - Waves 7-11: signing census and source-text conversion.
  - Waves 12-13: golden master, env matrix and ordering/identity tests.
  - Wave 14: commit-taxonomy check.
  - Wave 15: successor seal and the full-suite gate.
**Conventions**: D-STOP-THE-LINE (confirmed S0/S1 is re-surfaced immediately, and so is any confirmation that falsifies a scoping premise; characterization that exposes a new one is tagged `SUSPECT`); D-NONCE-AUTHORITY-ALL (nonce candidates #10, #11, and #17 are triaged on the real `withNonceLock`; the census becomes the standing proof); D-TEST-BOTH (no hollow REDs).
**Operator decisions**: None needed to start. Triage evidence informs the OD-6, OD-11, and OD-14 to OD-18 rulings. The intent-row half of OD-18 depends on whether candidate #14 is confirmed.
**Research flag**: Yes (fake JSON-RPC transport harness design, env-matrix snapshot design, AST tooling for the signing census).
**Plans**: 33/33 plans complete in 15 execution waves

Plans:
**Wave 1**
- [x] 23-01-PLAN.md — Real-path harness tracer: one real buy end to end; unknown methods, reads and URLs fail loudly (AC-01, AC-03)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 23-28-PLAN.md — Simulated node's transaction, fee and log model, and every launch route
- [x] 23-03-PLAN.md — Migration golden tests and the real-migration test database helper (AC-04 to AC-07)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 23-02-PLAN.md — Ordered timeline with DB capture, known-bug marker, mock-list gate wired into npm and CI (AC-02, D-07, D-08, D-14)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 23-04-PLAN.md — Register checker: triage outcomes, D-21 rules, --stage triage, set-triage.ts
- [x] 23-27-PLAN.md — Harness restart on a real temp-file database, and a real child process sharing it and subscribing over a loopback socket

**Cross-cutting constraints:** <!-- gsd:generated -->
- D-04: chain data is synthetic and built with real ethers encoders
- AC-08: Each of the 59 register entries has exactly one outcome from Requirement 3, or is on a list of unreproduced entries the operator has reviewed.
- AC-11: A test covering several entries asserts each one, and every entry names its own status and test.
- AC-17: Every S0/S1 closed as NOT-A-BUG has a recorded operator ruling.
- AC-09: Each expected-fail test asserts the correct behavior and fails on that assertion. A setup error, type error or timeout reports as a real failure.
- D-10: one test file per root cause, named after the lead finding
- AC-12: Race findings are shown by forcing the exact order of events, with no reliance on sleeps or timing.
- AC-38: A test removed rather than converted appears by name with its reason in the plan summary.
- SPEC Requirement 8: each file is converted and keeps protecting the same behavior
- A conversion that changes a test title or removes a test is recorded in .planning/audit/inputs/rails-test-edits.json with its before and after, so test-identity can honour it
- AC-20: Each scenario's recording contains its op logs, submitted transaction requests and calldata, relay request bodies, and database writes.
- AC-24: 3 runs in a row produce byte-identical output.
- Each recording is committed once and tagged per the Tag rule

**Wave 5 (triage, one file per root cause)**
- [x] 23-05-PLAN.md — Buy submission and money out: AUD-BUY-002, -003, -015, -030, -033, AUD-TX-007
- [x] 23-06-PLAN.md — Entry gates and alerts, including the S0: AUD-BUY-001, -006, -009, -011, -027, -028
- [x] 23-07-PLAN.md — Exit monitoring and pricing: AUD-EXIT-001, -002, -003, -004, -013, -015
- [x] 23-08-PLAN.md — Exit lifecycle and dashboard sells: AUD-EXIT-005, -007, -008, -014, AUD-API-001
- [x] 23-09-PLAN.md — Nonce lock and concurrency: AUD-TX-001, -002, -003, AUD-BUY-004, -010, -025, AUD-EXIT-009
- [x] 23-10-PLAN.md — WebSocket lifecycle and anti-rug: AUD-ANTIRUG-001, -003, -004, -005, AUD-API-002, AUD-BUY-008
- [x] 23-11-PLAN.md — Risk limits and database: AUD-DB-001, -002, -003, -004, -007, -021
- [x] 23-12-PLAN.md — Crash-class child processes: AUD-ANTIRUG-002, AUD-API-008, AUD-TX-009, AUD-BUY-005
- [x] 23-13-PLAN.md — Static and import-order proofs, including AC-14: AUD-SCRIPTS-001, -002, AUD-BUY-007, AUD-DB-005, -006
- [x] 23-14-PLAN.md — Closures by rail test (AC-13): AUD-TX-004, -005, AUD-RAIL-001, -002, AUD-TESTI-001, -011, AUD-TESTU-001
- [x] 23-15-PLAN.md — Candidate 26 manual relay request, after operator approval: AUD-TX-006 (AC-15)
**Wave 6**
- [x] 23-16-PLAN.md — Plain-language operator batch from three identical runs, rulings, and a passing register (AC-08, AC-10, AC-16 to AC-18)
**Wave 7**
- [x] 23-17-PLAN.md — Standing signing census gate with named exceptions (AC-32 to AC-36)
- [x] 23-29-PLAN.md — In-memory mutant mechanism and proof runner for the source-text conversions
**Wave 8**
- [x] 23-18-PLAN.md — Source-text conversion, part 1 of 4: bot wiring test
**Wave 9**
- [x] 23-31-PLAN.md — Source-text conversion, part 2 of 4: CLI, lock and entry-point tests
**Wave 10**
- [x] 23-30-PLAN.md — Source-text conversion, part 3 of 4: anti-rug and config tests
**Wave 11**
- [x] 23-19-PLAN.md — Source-text conversion, part 4 of 4, and the standing AST check (AC-37)
**Wave 12**
- [x] 23-20-PLAN.md — Recording format and update command; Flashbots V2 with all five exits (AC-20 to AC-26)
**Wave 13**
- [x] 23-21-PLAN.md — Flashbots V3 recordings
- [x] 23-22-PLAN.md — bloXroute and public routes, risk gate, fee and gas recordings (AC-19, AC-22)
- [x] 23-23-PLAN.md — Env-matrix snapshot across config, chain registry and risk manager (AC-27 to AC-29)
- [x] 23-24-PLAN.md — Boot, resume and arm ordering, listener counts, same-block order, singleton identity (AC-30, AC-31)
**Wave 14**
- [x] 23-25-PLAN.md — Commit check protecting the recordings and the env snapshot (AC-39 to AC-44)
- [x] 23-32-PLAN.md — Restart triage tests on the real boot and the real onRestart; AC-37 allow list back to the 3 dashboard tests (operator ruling 2026-11-12)
- [x] 23-33-PLAN.md — Per-run record of compared recordings and a check that every committed recording was compared (closes the 23-25 gap; operator ruling 2026-11-12)
**Wave 15**
- [x] 23-26-PLAN.md — Successor seal, seal-tool fix, full-suite gate and src/ diff review (AC-45, AC-49 to AC-52)

### Phase 24: Capital-Safety Fixes
**Goal**: Every confirmed capital-safety finding is fixed on the current layout, with RED→GREEN real-path proof. After this phase:
- Monitoring cannot be silently stopped, and an anti-rug emergency sell never waits behind a buy.
- No buy can be lost, double-fired, submitted unprotected, triggered by an unauthorized source, or sized against disabled limits.
- Every held position is monitored with correct pricing, and its sells are bounded and private.
- Anti-rug protection survives a dashboard stop and WebSocket reconnects.
- No confirmed S0/S1 finding remains open before any move begins.
**Depends on**: Phase 23; operator rulings batched in this phase's discussion
**Requirements**: CAP-01, CAP-02, CAP-03, CAP-04, CAP-05, CAP-06, CAP-07, CAP-08, CAP-09, CAP-10, CAP-11, CAP-12, CAP-13, CAP-14, CAP-15, CAP-16, CAP-17, CAP-18
**Success Criteria** (what must be TRUE):
  1. Every CAP item closes with proof (D-255, the D-61/D-120/D-252 rule). Either a failing real-path test is committed before the fix commit and passes after it, with one full railed suite run at the end of each gate and no independent re-run of each proof, or the item closes as NOT-A-BUG with evidence. `behavior:` commits cite at least one finding ID (OD IDs where one applies; SPEC AC-41). The signing-site census reports `>= N` sites with every src/ site under `withNonceLock`, and the 12 scripts/ sites escalated to Phase 29 (ESC-SCRIPTS-01, AUD-SCRIPTS-002).
  2. Monitoring cannot be silently stopped, on the real lock:
     - A rejected handler is contained, and a global `unhandledRejection` handler alerts and shuts down in a controlled way (OD-6).
     - Re-entrant `withNonceLock` acquisition throws, and lock waits are bounded and alerted.
     - An anti-rug emergency sell gets the wallet's nonce authority ahead of an in-flight buy escalation (OD-17).
  3. The buy path is safe for both V2 and V3:
     - A landed buy is always held and armed, never recorded as failed.
     - No transaction with `minOut = 0` reaches the broadcaster (OD-15).
     - One `chain:token` yields exactly one submission.
     - Invalid numeric env values fail boot through one shared parser.
     - The Telegram allowlist is fail-closed (OD-16).
     - A crash between submission and the trade row cannot leave an untracked position (OD-18; schema 7→8 if adopted).
     - The dead approve paths are deleted.
  4. The exit and anti-rug path is safe:
     - Private sells carry the OD-14 minOut, confirmed by fork replay of the LADYS and rug fixtures.
     - Exit monitors retry on a missing initial price, with an alert.
     - Pricing is decimals-correct, and an entry price of 0 cannot disable the stops.
     - Approvals are fee-capped and private through `withNonceLock`.
     - Dashboard stop-chain and WS reconnects leave anti-rug armed for every held position, under a single per-chain owner with no leaked providers (OD-11).
  5. The register shows zero confirmed S0/S1 findings outside `fixed`/`verified` or an explicit operator escalation, and none was deferred automatically.
  6. A second bot process on the same wallet is refused whichever OS user or `HOME`/`USERPROFILE` value it starts with, or an operator decision records why the per-user lock stays (CAP-18, AUD-TX-026).
**Waves** (each wave closes with independent RED→GREEN re-runs, the full suite, and the census before the next starts):
  - Wave A: nonce authority and failure containment (CAP-05, CAP-10, CAP-11, CAP-18).
  - Wave B: buy path (CAP-01, CAP-02, CAP-04, CAP-06, CAP-09, CAP-14, CAP-16).
  - Wave C: exit and anti-rug (CAP-03, CAP-07, CAP-08, CAP-12, CAP-13, CAP-15).
  - Wave D: CAP-17 sweep of every other confirmed S0/S1.
**Conventions**: D-STOP-THE-LINE (CAP-17 is the closer; a new capital bug found mid-fix becomes a decimal phase, not a fix-in-flight); D-NONCE-AUTHORITY-ALL (the priority lane lives inside the lock, not around it; buys, sells, and approvals all go through `withNonceLock`); D-ROLLBACK (no flag restores old lock semantics or fail-open minOut; dead approve paths are deleted outright); D-EVIDENCE-BAR (closure is RED→GREEN real-path evidence; fork replay proves calldata and accounting, not inclusion; no live claim before Phase 32); D-FORK-REHEARSAL; D-ALERTS; D-ENV-EXAMPLE [USER-BINDING]; D-TEST-BOTH.
**Operator decisions**: OD-6, OD-11, and OD-14 to OD-18 are batched in this phase's discussion, each decided before its wave. OD-25 is needed only if a risk default changes. A CAP-15 card is needed if approvals stay public. OD-9 and OD-10 may be batched here too, since Phase 25 needs them.
**Research flag**: Yes (per-finding research; AsyncLocalStorage lock-held enforcement and priority-lane design; write-ahead intent row and boot reconciliation; single per-chain WS-owner design for H1/H2; OD-14 fork replay).
**Plans**: 31/31 plans complete: 21 in 21 execution waves, then 8 gap-closure plans (24-22..24-29) after 24-VERIFICATION.md returned gaps_found, then 24-30 for the two regressions the phase-gate security re-check found, then 24-31 for the round-2 code review (its open criticals only, operator ruling D-669); all grouped by subsystem and run one at a time in number order (risk is isolated per commit: one `behavior:` commit per finding, each proven at its own last fix commit per D-56; shared execution rules in `24-FIX-PROTOCOL.md`, which maps every population entry and ruling to its plan)

Plans:
**Phase Wave 0: rulings, tooling, triage, fork run** (execution waves 1-4)
- [x] 24-01-PLAN.md — Record every card ruling (51 cards, bound to their D-xx by a committed ruling map, line-ending independent; D-57 on OD-17 and OD-54, D-58 on OD-17, OD-54 and OD-65); register AUD-DB-025 (group H) and AUD-DB-026 (D-54); cards OD-71..OD-74; UFV owners and AUD-TESTQ-030..035 to Phase 24, OD-10/LOG_LEVEL to Phase 29
- [x] 24-02-PLAN.md — Phase 24 tooling: frozen population and `check.ts --stage phase24 [--through-wave]`, `fixedBug`, set-triage `--phase 24`, AC-06 flip gate, `revert-proof.ts` (proof at each fix's own commit, D-56, with content validation, pinned proofs for containment commits and one claim per test), wave gate with committed `GATE-RESULT.json`, shared env parser and AC-62 gate, database baseline and R9 check
- [x] 24-03-PLAN.md — Harness reorg capability (`FakeNode.reorg`), then triage of all 14 group-C candidates before any fix touches them
- [x] 24-04-PLAN.md — Fork helpers, redactor (every output path, wrapper `--redact-fork-url` streaming), fork runs under the rails ledger, capture script and the seven checks; operator fixture capture (D-55, D-34, HORSE token) and first real fork run (R8, plus the Phase-22-changed fork files, closing AUD-TESTQ-030..035); D-49 premise table and the verbatim re-ruling route

**Phase Wave A: nonce authority, containment, process lock, WebSocket owner** (execution waves 5-8)
- [x] 24-05-PLAN.md — Nonce lock and signing-path bounds: AUD-TX-001, -008, -011, -012, -029, -020, -009, -003 (bounded waits, priority lane), AUD-EXIT-014 (same-token upgrade with queued-exit promotion and a full-position result); the lock's lending primitive for the D-57/D-58 takeover
- [x] 24-06-PLAN.md — Boot, containment, process exclusion: AUD-BUY-038, AUD-EXIT-019, AUD-TX-028, AUD-BUY-005, AUD-API-008, global handler, AUD-TX-026, AUD-DB-025, AUD-DB-015 (if confirmed)
- [x] 24-07-PLAN.md — WebSocket owner: AUD-ANTIRUG-002, -001, AUD-BUY-008, AUD-ANTIRUG-008, AUD-ANTIRUG-025; AC-42 reconnect cases
- [x] 24-08-PLAN.md — Wave A gate: independent R2 re-runs (validated before promotion, pinned proofs), full suite with committed `GATE-RESULT.json`, census ratchet

**Phase Wave B: buy path, settings, accounting, fees, deliberate buy, redaction, read-only preflight** (execution waves 9-15)
- [x] 24-09-PLAN.md — Risk limits and settings (status lifecycle, wei units, buy gas and position-link schema, cost shares that survive close): AUD-DB-001, AUD-API-003, AUD-ANTIRUG-017, AUD-EXIT-016, -022, AUD-DB-003, AUD-API-001, AUD-DB-002, -013, -014, AUD-API-016, -017
- [x] 24-10-PLAN.md — Buy records and exclusivity (write-ahead buy intents schema, kill points, claim and reservation): AUD-DB-021, AUD-DB-004, AUD-BUY-002, -020, -004, -010, AUD-EXIT-018 (if confirmed)
- [x] 24-11-PLAN.md — Buy intake, floors and safety gates: AUD-BUY-006, -021, -017, -003 (+ D-27 deliberate legs), -033, -015, -027, -019, -016, -028, -007 (floor 22), -013, -032, -014 (if confirmed)
- [x] 24-12-PLAN.md — Fee model and bounded settle, with the D-57/D-58 takeover of a settling public nonce (below the ceiling or stuck at it): AUD-TX-007, -027, -021, -010, -019, -016, -018 (if confirmed), -030, AUD-BUY-018, AUD-TX-002, AUD-BUY-025, AUD-EXIT-009, AUD-EXIT-010
- [x] 24-13-PLAN.md — Deliberate buy inside the main bot: AUD-BUY-001 (S0), AUD-SCRIPTS-004, AUD-BUY-030
- [x] 24-14-PLAN.md — Operator preflight path (secret redaction, key reporting, read-only preflight, backed-up `db:upgrade`): AUD-DB-009, -010, -026, -006
- [x] 24-15-PLAN.md — Wave B gate (validated proofs, assertion-edit review, `GATE-RESULT.json`) and the AC-35 deliberate-buy rule update

**Phase Wave C: exit, anti-rug, dashboard controls** (execution waves 16-20)
- [x] 24-16-PLAN.md — Exit sells, floors (net of sell tax) and approvals: AUD-EXIT-001, -026, -006 (if confirmed), -004, AUD-BUY-029, AUD-EXIT-024, -011 (if confirmed); post-fix production-sell fork replay (operator step)
- [x] 24-17-PLAN.md — Exit monitor, outcomes and records (exit_state schema; D-37 operator decision if needed): AUD-EXIT-002, -003, -015, -005, -021, -007, -013, -025, -017/-020/-023 (if confirmed)
- [x] 24-18-PLAN.md — Dashboard chain controls and sell buttons (Emergency Sell All job with the D-58 nonce takeover): AUD-API-002, AUD-BUY-011, AUD-EXIT-008, AUD-API-004, -015
- [x] 24-19-PLAN.md — Anti-rug detection, recovery and evidence (breaker and dry-run evidence schema): AUD-ANTIRUG-003, -004, -021 (if confirmed), -005, -018, AUD-BUY-036, AUD-ANTIRUG-006/-019/-020 (if confirmed), -010, AUD-DASH-003
- [x] 24-20-PLAN.md — Wave C gate (validated proofs, `GATE-RESULT.json`, dashboard evidence record)

**Phase Wave D: closer** (execution wave 21)
- [x] 24-21-PLAN.md — Final R9, AC-49 scan, operator review of open candidates, final `--stage phase24` PASS on validated proofs; schema-7 preflight rehearsal, then R10 operator preflight on the real `.env` (with the data-change response); successor seal SEAL-24

**Gap closure** (D-253..D-260; the 134 code-review findings of 24-REVIEW.md: 112 registered and fixed, 2 fixed with another finding, 20 carried to Phase 29)
- [x] 24-22-PLAN.md — Register the 112 gap findings on decided Phase 24 cards; fix the gate and tool findings CR-18, WR-54..WR-57, IN-54, IN-55, IN-57, IN-58
- [x] 24-23-PLAN.md — Settings and database (G5): CR-17, WR-30..WR-35, IN-26..IN-30 (the live `db:upgrade` waited for these)
- [x] 24-24-PLAN.md — Anti-rug detector and WebSocket owner (G1): CR-10..CR-13, WR-18..WR-23, WR-52, IN-15, IN-17, IN-18
- [x] 24-25-PLAN.md — Buy path, boot and alerts (G4): CR-01..CR-04, WR-01..WR-08, IN-04, IN-06..IN-08 (WR-01 refuses upgradeable proxies, D-256); the T-24-11016 SIGKILL kill point
- [x] 24-26-PLAN.md — Wallet lock, settle and relays (G3): CR-14..CR-16, WR-24..WR-28, IN-12, IN-20..IN-25 (one lock per chain, D-257)
- [x] 24-27-PLAN.md — Exits (G2): CR-05..CR-09, WR-10..WR-17, IN-09..IN-11, IN-13, IN-14 (D-250, D-258); post-fix fork replay
- [x] 24-28-PLAN.md — API and dashboard (G6): WR-36..WR-53 except WR-52, IN-36, IN-38..IN-44, IN-48..IN-51 (each chain's Stop persisted, D-259); dashboard rebuild
- [x] 24-29-PLAN.md — Close-out: gate run D, final R9 (schema 7 → 18), R10 preflight re-run, documents, SEAL-24b
- [x] 24-30-PLAN.md — Phase-gate regressions (D-598..D-601): AUD-EXIT-048 (T-24-11711) and AUD-TX-052 (T-24-11214) fixed, the T-24-10515 re-arm case; gate run E, R10 preflight re-run, SEAL-24c
- [x] 24-31-PLAN.md — Round-2 review gaps under D-669 (only the open criticals): T-24-11213 not reachable at HEAD, its live cases WR-66 and WR-75 fixed (AUD-EXIT-049) with a backstop (D-635); CR-19..CR-28 fixed (CR-27 per D-636: db:upgrade and the boot refuse while another process has the database open); WR-67, WR-68, WR-71, WR-73, WR-101 and five info items fixed on the way; the other 61 open round-2 IDs carried to Phase 29; gate run F, R10 preflight re-run, SEAL-24d

### Phase 25: Behavior-Neutral Cleanup & Dependencies
**Goal**: The codebase is normalized, formatted, and de-junked, with dead code and import cycles removed. Contracts tooling lives in its own package on Hardhat 2. Every runtime dependency is at latest, with zero production vulnerabilities and a clean install that does not need `--legacy-peer-deps`. Every step is provably behavior-neutral except one cited fix, the honeypot alert text, and seven review fixes the operator approved on cards OD-77 and OD-78 (accepted in 25-UAT.md, 2026-12-10).
**Depends on**: Phase 24 (the safety net and the capital fixes are in place before the reformat)
**Requirements**: CLEAN-01, CLEAN-02, CLEAN-03, CLEAN-04, CLEAN-05, HYG-01, HYG-02, HH-01, DEPS-01, DEPS-02, DEPS-03, DEPS-04, DEPS-06
**Success Criteria** (what must be TRUE):
  1. `.gitattributes` and `git add --renormalize .` land in their own commit. Prettier (+ Tailwind plugin) then lands as one isolated `fmt:` commit registered in `.git-blame-ignore-revs`, excluding `contracts/`, `.planning/`, `ignition/deployments/`, and fork fixtures. Every cleanup and `deps:` commit has zero decision-trace diff. The planned `behavior:` commit cites its decision ID: New-Token alerts reporting the real honeypot result. The seven `behavior(25-review)` commits each cite card OD-77 or OD-78.
  2. Audited dead code is gone, and the root is clean:
     - knip reports zero unused files, exports, and dependencies at the root.
     - The cycle check reports zero cycles.
     - Env loading happens once, as the first import of every entry point.
     - `.DS_Store`/`.idea/` are untracked, and stale root files are removed.
     - A hash check shows the sweep never touched `data/`, `.env*`, or `ignition/deployments/`.
  3. The contracts package runs on Hardhat 2. Its Ignition state hash-matches the SAFE-01 manifest, its bytecode is identical to the pre-move build, and the fork suite passes with the updated harness and artifact paths. The root `package.json` metadata is correct (`engines`, `packageManager`, no nonexistent `main`), and `.nvmrc` is present.
  4. Runtime dependencies are current and the tree is clean:
     - `npm audit --omit=dev` reports 0.
     - Runtime deps are at latest, landed one major per commit.
     - `uuid` is replaced by `crypto.randomUUID()`.
     - `npm ls ethers` shows a single ethers.
     - `npm ci` succeeds without `--legacy-peer-deps` on Windows and Linux.
  5. better-sqlite3 13 opens a copy of the production DB, never the live file, with migrations, WAL, and the persisted kill-switch state intact.
  6. The first real mainnet fork run and the unrun fork verifications it answers moved to Phase 24 (24-SPEC R8).
**Waves** (the four gate-waves as run; each ends in a gate plan, 25-08, 25-13, 25-21 and 25-26, with a zero decision-trace diff):
  - W1: hygiene and fork harness.
  - W2: contracts package, `.env.example` and format.
  - W3: dead code, cycles, env-first, CLEAN-05 and knip.
  - W4: better-sqlite3 13 on a prod-DB copy, runtime dependencies, Node 26 and the clean install.
**Conventions**: D-STOP-THE-LINE (a cleanup or bump that moves the trace on a money path, or any change to the Ignition record or bytecode during relocation, halts the wave and is re-surfaced); D-ROLLBACK (dead paths deleted outright; no shims at the old Hardhat paths); D-NONCE-AUTHORITY-ALL (census unchanged except for deleted dead signing sites, including across the ethers bump); D-EVIDENCE-BAR (submission-path bumps are not live-proven until Phase 32).
**Operator decisions**: OD-9 (ruled in Phase 24, D-53: delete-after-audit) applies in Wave 3, plus the CLEAN-05 alert-text card. OD-1 is resolved (OpenZeppelin stays at 5.4.0). OD-3 defaults to keeping axios 1.21. OD-2 interim: keep the Flashbots library with `overrides` until Phase 29. OD-13 is ruled Node 26 (D-10, card OD-13): `engines` ≥ 26.15.0 and `.nvmrc` 26.15.0 (the operator chose the 26.15.0 security release over the planned 26.14.0).
**Research flag**: No (mechanical; the versions and the `allowScripts` fix are verified). The relocation needs care around Ignition state paths and the fork-harness spawn path.
**Plans**: 26/26 plans complete in four gate-waves (W1 hygiene and fork harness; W2 contracts package, `.env.example`, format; W3 dead code, cycles, env-first, CLEAN-05, knip; W4 better-sqlite3 13, runtime deps, Node 26, clean install)

Plans:
**Wave 1**
- [x] 25-01-PLAN.md — `.gitattributes` + renormalize (AUD-OD21-001); merge-aware AC-14 proof chain (Phase 24 check passes on main after the PR #4 merge); Phase 25 closure record in the audit register

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 25-02-PLAN.md — Phase 25 wave-gate script; SPEC traceability (D-07 Boundaries, D-11 note on AC-13)
- [x] 25-03-PLAN.md — Repo junk sweep with operator before/after hashes; backup-state no longer requires the root `.bak` (HYG-01)
- [x] 25-04-PLAN.md — `check-empty-files.sh` checks the staged blob (AUD-SCRIPTS-010, failing test first)
- [x] 25-05-PLAN.md — Hardhat child env without keys; config isolation (AUD-TESTI-017, failing test first)
- [x] 25-06-PLAN.md — Fork harness fails closed, zero-executed check, shared tripwire (AUD-TESTI-021/-024, failing test first)
- [x] 25-07-PLAN.md — Delete `addLiquidity.ts` and `deploySepoliaTest.ts` (D-07); census 27 → 17, floor 24 → 17

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 25-08-PLAN.md — W1 closures (AUD-TESTI-019/-022/-023 to Phase 28) and the W1 gate

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 25-09-PLAN.md — `contracts/` package on Hardhat 2: pure rename, exact pins, Ignition hashes and byte-identical bytecode

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 25-10-PLAN.md — Root rewiring to the package; Hardhat leaves the root; CI contracts jobs and docs
- [x] 25-11-PLAN.md — `.env.example` two-way sync test and edits (AUD-ROOT-004)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 25-12-PLAN.md — Dev tools (D-12), Prettier config, the one `fmt:` commit, `.git-blame-ignore-revs`

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 25-13-PLAN.md — W2 closures, commit-order checks and the W2 gate

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 25-14-PLAN.md — Dead code: gasManager, raceTelemetry (OD-9), pairDiscovery, legacy tokenSafety, exitManager overloads

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 25-15-PLAN.md — Env loader as the first import in `src/` (D-03 LOG_LEVEL order kept; env matrix unchanged)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 25-16-PLAN.md — Env-loading scripts switch to the loader; AC-13 / D-11 partition test

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 25-17-PLAN.md — Cycle 1: anti-rug registry state leaf; dependency-cruiser config (D-09)

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 25-18-PLAN.md — Cycle 2: alpha-drop handlers passed in; `check:cycles` at zero

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 25-19-PLAN.md — CLEAN-05: card OD-76, failing tests, the one `behavior:` commit (AUD-BUY-009)

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 25-20-PLAN.md — knip at zero (entry points only); unused root deps and `main` removed

**Wave 15** *(blocked on Wave 14 completion)*
- [x] 25-21-PLAN.md — W3 closures and the W3 gate

**Wave 16** *(blocked on Wave 15 completion)*
- [x] 25-22-PLAN.md — better-sqlite3 13 verified on the operator's prod-DB copy (DEPS-06)

**Wave 17** *(blocked on Wave 16 completion)*
- [x] 25-23-PLAN.md — Runtime deps at registry latest re-resolved at run time (dotenv 18 and helmet 9 each alone), two named overrides, `crypto.randomUUID()`; audit 0; `npm outdated` check

**Wave 18** *(blocked on Wave 17 completion)*
- [x] 25-24-PLAN.md — Node 26 (26.15.0, the operator's choice over the planned 26.14.0): operator install, shared Node-floor helper, `.nvmrc`, engines, CI

**Wave 19** *(blocked on Wave 18 completion)*
- [x] 25-25-PLAN.md — `npm ci` without the legacy peer setting (AUD-ROOT-001); OD-13 ruled in card, ROADMAP, REQUIREMENTS, STATE

**Wave 20** *(blocked on Wave 19 completion)*
- [x] 25-26-PLAN.md — Final gate on Node 26, operator fork run and preflight, phase-wide checks, register views

### Phase 26: Toolchain & ESM
**Goal**: The bot runs as ES modules under Node's built-in type stripping, with no ts-node and no wrapper process. Tests run on Vitest 5 with none dropped. ESLint 10 is configured but not yet blocking. Consolidated `nodenext` tsconfigs type-check `test/` and `scripts/`, TS 7 is the type-check gate, and CI runs on SHA-pinned actions on Node 26 only (OD-13, ruled in Phase 25). Trading behavior is unchanged.
**Depends on**: Phase 25 (contracts are already isolated, so Hardhat stays out of the bot's module system)
**Requirements**: TOOL-01, TOOL-02, TOOL-03, TOOL-04, TOOL-05, TOOL-06, TOOL-07, CI-04
**Success Criteria** (what must be TRUE):
  1. The toolchain is in place:
     - Vitest 5 per-project test counts equal the baseline plus intentional additions, shown in a committed count diff.
     - `npm run lint` runs ESLint 10 + typescript-eslint (`strictTypeChecked`, on the TS 6 alias) with the OD-4/OD-5 policies, non-blocking.
     - tsconfigs are consolidated on `nodenext`, with `test/` and `scripts/` type-checked.
     - TS 7 `tsc` passes on root and dashboard, with the TS 6 alias used only by compiler-API consumers and a tracked removal note (TOOL-F1).
  2. The bot runs as ES modules:
     - ts-node is gone.
     - A real-Node import smoke (not Vitest) imports every entry point under the dummy env and a temp `DB_PATH`, and starts no listeners.
     - The decision trace is byte-identical.
     - Each lock and registry singleton loads exactly once.
     - The Flashbots bundle path is rehearsed under ESM on both the harness and the fork, with no cross-boundary `instanceof`.
  3. Under the exact new start command, a single Ctrl+C in Git Bash and in PowerShell triggers only stage-1 graceful shutdown. This is proven with an entry point that installs the real SIGINT handler, not by booting the trading bot. The runbook, `package.json` scripts, and STATE.md operating notes change in the same plan as the command, and nothing still names `npx ts-node`.
  4. GitHub Actions are pinned by commit SHA, workflows declare `permissions: contents: read`, and unit + integration tests run on Node 26, the version `.nvmrc` names (OD-13, ruled in Phase 25: one Node version, no matrix). Any Node 26 failure is triaged as a finding, never allowlisted.
**Waves**:
  - Wave 1: Vitest 5 on CommonJS, with a test-count diff.
  - Wave 2: TS 6 alias, ESLint 10 config (non-blocking), consolidated `nodenext` tsconfigs covering `test/` and `scripts/`.
  - Wave 3: SHA-pinned actions on Node 26 (no version matrix).
  - Wave 4: ESM + type stripping + import smoke + Flashbots ESM rehearsal + Ctrl+C test, with the runbook, scripts, and STATE start-command updates in the same plan (TOOL-07).
  - Wave 5: TS 7 `tsc` gate, plus a final sweep confirming nothing names `npx ts-node`.
**Conventions**: D-NONCE-AUTHORITY-ALL (a dual-loaded `withNonceLock` would split the nonce authority, so the SAFE-03 guards must hold under ESM); D-STOP-THE-LINE (a money-path test that drops or changes outcome under Vitest 5 is investigated, never deleted to get green); D-FORK-REHEARSAL; D-EVIDENCE-BAR (the ESM runtime on the submission path is live-proven only at Phase 32); D-ROLLBACK (ts-node removed outright; no dual start command).
**Operator decisions**: OD-4, OD-5 and the OD-23 strictness target are ruled (D-03, D-09, D-10; Decision Index rows, plan 26-14). OD-7 was decided at scoping (fallback if blocked: stay CommonJS with contracts still isolated). OD-13 is ruled in Phase 25 (D-10, card OD-13): Node 26 only (26.15.0 in `.nvmrc`); CI tests that one version, with no Node 24 leg.
**Research flag**: Yes (ESM boot spike: dual ethers with the Flashbots bundle, gramjs subpaths, `import.meta.main`, `package.json#imports` with Vitest/knip/dependency-cruiser, Vitest 5 mocking under type stripping).
**Plans**: 16/16 plans complete

Plans:
**Wave 1**
- [x] 26-01-PLAN.md — Vitest 4 counts, Vitest 5

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 26-02-PLAN.md — Scripts inert on import (`recover-sell-ladys.ts` first); script Node floor as a first import
- [x] 26-03-PLAN.md — Two-stage shutdown in its own module, bot Node floor, contracts logger (D-14)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 26-04-PLAN.md — Test children start as `node <file>.ts`; ts-node added in one place

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 26-05-PLAN.md — Type fixes outside `test/realpath` (D-12 corrections apart)
- [x] 26-06-PLAN.md — Type fixes in `test/realpath`, no proof text touched

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 26-07-PLAN.md — `.ts` specifiers, type-only imports, strippable syntax, gramjs subpaths

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 26-08-PLAN.md — W1 gate (first full Vitest 5 run) and the committed count diff

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 26-09-PLAN.md — The switch: ES modules on plain node, TS 6 alias and TS 7, ts-node out, start-command docs

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 26-10-PLAN.md — Harness under ESM: rails, singleton proofs, two ethers copies

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 26-11-PLAN.md — Type check at zero, remaining tests, real-Node import smoke

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 26-12-PLAN.md — W2 gate with the Phase 24 register check; one-time SPEC checks

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 26-13-PLAN.md — Ctrl+C proof in both shells (operator); stop and start notes final
- [x] 26-14-PLAN.md — Rulings in the Decision Index; SPEC and tracking notes

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 26-15-PLAN.md — SHA-pinned read-only CI with the new steps; ESLint 10 with its baseline

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 26-16-PLAN.md — End-of-phase checks, operator fork run, findings batch (D-11)

### Phase 27: Domain Restructure & Runtime Seams
**Goal**: `src/` is organized by domain and `src/utils/` is gone. The oversized files are split, with `bot.ts` dissolved last and no file over 400 lines, and dependency-cruiser enforces the architecture and the money-path rules. Imports are side-effect-free behind explicit `init()`, one config module is the only reader of `process.env`, poll loops cannot overlap, and a registry owns every timer. Oversized functions are decomposed; money-path ones only under OD-12.
**Depends on**: Phase 26
**Requirements**: STRUCT-01, STRUCT-02, STRUCT-03, STRUCT-04, STRUCT-05, STRUCT-06, QUAL-04, QUAL-05
**Success Criteria** (what must be TRUE):
  1. Every move commit is a pure move, and every split commit passes the non-import-statement-hash multiset check; each has zero decision-trace diff. Importers and `vi.mock` specifiers are updated in the same commit, the mock-path gate passes on every commit, and no compatibility shims exist at old paths.
  2. `src/` is organized by the 13 domains, `utils/` is gone, and `app/main.ts` is the entry point; its start-command change updates the runbook, scripts, and STATE notes in the same plan. No `src/` file exceeds 400 lines (comments excluded). dependency-cruiser blocks in CI on:
     - violations of the direction matrix
     - cycles
     - signing outside the nonce-authority signer
     - snipe paths that reach public submission
     - non-leaf use of `api/`

     Each rule is shown failing on a violating fixture.
  3. Runtime seams are in place:
     - Importing any module other than `app/main.ts` has no side effects, proven by an import-side-effect test.
     - One validated config module is the only reader of `process.env`, and per-call reads keep their per-call semantics.
     - Each poll loop runs at most one cycle at a time.
     - Shutdown leaves zero live timers.
     - The overlap change lands as a `behavior:` commit citing its decision.
  4. The boot/resume/arm ordering, same-block ordering, listener-count, singleton-identity, and signing-census tests pass unchanged throughout. Money-path functions (`executeFullSell`, the snipe handlers, `executeDeliberateBuy`) are decomposed only with characterization, RED tests, and OD-12 sign-off. If OD-12 declines, a recorded config override scopes them out of the size gate.
**Waves**:
  - Wave 1: foundation domains via pure moves, then splits: `infra` (including the db split with `runMigrations`), `config`, `chain` (chainRegistry split), `safety`, `risk` (affordability extracted from preflight), `submission`.
  - Wave 2: trading domains plus splits: `exit`, `anti-rug`, `ops`/preflight, `execution`, `detection`, `api`. Then `bot.ts` is dissolved into `app/main.ts` last, followed by the 400-line gate and the dependency-cruiser rules.
  - Wave 3: runtime seams: explicit `init()`, the single config module, non-overlapping loops, and the disposables registry.
  - Wave 4: function decomposition. Non-money functions freely; money-path functions per OD-12.
**Conventions**: D-NONCE-AUTHORITY-ALL (nonceAuthority identity is preserved, the R-SIGN rule makes it structural, and decomposed money-path functions keep every signing call inside `withNonceLock`); D-ROLLBACK (no shims, no `bot.ts` stub, no fallback to import-time init); D-STOP-THE-LINE (a capital bug exposed by a move is not fixed inside the move commit; it is re-surfaced and may spawn a decimal phase); D-ENV-EXAMPLE [USER-BINDING] (the config module becomes the source of truth for the env reference).
**Operator decisions**: Decided 2026-12-15 (SPEC interview, recorded in plan 27-01): the poll-overlap card OD-80 (candidate #21; D-26, skip-in-flight, the D-33 skip rule for every repeating async loop) and OD-12 (D-24, decompose; money-path functions only after the AC-15 list is approved). OD-63 is decided typed-schema (D-25; implemented per D-05 to D-07).
**Research flag**: No (standard mechanics; re-measure line ranges and function sizes at plan time).
**Plans:** 35/35 plans complete (gate waves W1-W4 plus close; frontmatter waves 1-34)

Plans:
**Wave 1**
- [x] 27-01-PLAN.md — rulings on record: cards OD-12, OD-80 (poll overlap), OD-63 decided; SPEC notes; `--phase 27` closure records
- [x] 27-02-PLAN.md — size counter (400/120), dependency-cruiser wrapper, Phase 27 wave gate, invariant-test baseline

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 27-03-PLAN.md — restructure commit judge (pure move, split, break-up await count) and the move codemod

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 27-04-PLAN.md — placement, split map and dependency matrix; D-10 operator checkpoint before the first move

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 27-05-PLAN.md — infra moves (logger, notifier, broadcast, helpers, singleton guards, lock modules, db, provider)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 27-06-PLAN.md — config, chain, safety, risk, submission and exit-budget moves

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 27-07-PLAN.md — foundation splits A: database, env specs, legacy config, chain registry

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 27-08-PLAN.md — foundation splits B: nonce authority, settlement, reconciliation, MEV modules, bytecode scan, provider, preflight → risk

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 27-09-PLAN.md — W1 gate

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 27-10-PLAN.md — exit engine dissolved into exit/ behind its barrel

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 27-11-PLAN.md — anti-rug detector split; preflight → ops/preflight; detection moves

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 27-12-PLAN.md — bot.ts dissolution A: liquidity, buy pipelines, intents, DEX listeners

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 27-13-PLAN.md — bot.ts dissolution B and the entry point: src/app/main.ts, directEntry deleted (D-20), start references (AC-20)

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 27-14-PLAN.md — domain-layout test, dependency rules blocking in CI with failing fixtures, census signer set, W2 gate

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 27-15-PLAN.md — config schema on zod 4.6.7 with today's values and refusal text

**Wave 15** *(blocked on Wave 14 completion)*
- [x] 27-16-PLAN.md — process.env only in src/config/, scripts through config, env ban, env-recording generator on the schema

**Wave 16** *(blocked on Wave 15 completion)*
- [x] 27-17-PLAN.md — OD-63 behavior commits: ETH_RPC_URL with ALCHEMY_URL alias, schema validation, legacy CONFIG removed, .env.example sync

**Wave 17** *(blocked on Wave 16 completion)*
- [x] 27-18-PLAN.md — init seam I: init errors, shared test setup and initForTest (D-09, D-14), logger and database inits

**Wave 18** *(blocked on Wave 17 completion)*
- [x] 27-19-PLAN.md — init seam II: config/.env init, exit, risk and api inits, init order, import side-effect test

**Wave 19** *(blocked on Wave 18 completion)*
- [x] 27-20-PLAN.md — disposables registry owns every timer; shutdown order with the named backstop; timer ban

**Wave 20** *(blocked on Wave 19 completion)*
- [x] 27-21-PLAN.md — four poll loops guarded (OD-80) with bounded awaits; AC-36 ban; dashboard broadcast fix (AUD-API-012)

**Wave 21** *(blocked on Wave 20 completion)*
- [x] 27-22-PLAN.md — W3 gate

**Wave 22** *(blocked on Wave 21 completion)*
- [x] 27-23-PLAN.md — lock tokens (D-03); money-path list with coverage; AC-15 operator checkpoint

**Wave 23** *(blocked on Wave 22 completion)*
- [x] 27-24-PLAN.md — real-path pins for every reachable money-path branch (AC-16)

**Wave 24** *(blocked on Wave 23 completion)*
- [x] 27-25-PLAN.md — non-money break-ups (migrateSchemaSteps, buildChainRegistry, chainRoutes, tradeRoutes, createHttpPoller, bootFromResume)

**Wave 25** *(blocked on Wave 24 completion)*
- [x] 27-26-PLAN.md — ChainWsOwner decomposition and the four gray-zone functions

**Wave 26** *(blocked on Wave 25 completion)*
- [x] 27-27-PLAN.md — settleUnderLock and submitWithReconciliation break-ups

**Wave 27** *(blocked on Wave 26 completion)*
- [x] 27-28-PLAN.md — MEV strategy break-ups (Flashbots, passthrough, Bloxroute)

**Wave 28** *(blocked on Wave 27 completion)*
- [x] 27-29-PLAN.md — fullSellLocked break-up

**Wave 29** *(blocked on Wave 28 completion)*
- [x] 27-30-PLAN.md — executePartialSell and the two public-fallback sells

**Wave 30** *(blocked on Wave 29 completion)*
- [x] 27-31-PLAN.md — decideExitAttempt, recordAttemptFromChain, pollExitStrategy

**Wave 31** *(blocked on Wave 30 completion)*
- [x] 27-32-PLAN.md — deliberate buy (public leg in its own module), snipe handlers, decideIntent

**Wave 32** *(blocked on Wave 31 completion)*
- [x] 27-33-PLAN.md — size gates blocking in CI; W4 gate

**Wave 33** *(blocked on Wave 32 completion)*
- [x] 27-34-PLAN.md — D-13 findings batch, operator rulings, fixes and the W4R re-run

**Wave 34** *(blocked on Wave 33 completion)*
- [x] 27-35-PLAN.md — operator fork run on the final code (AC-50); validation sign-off

**Cross-cutting constraints:** <!-- gsd:generated -->
- A source file emptied by a split is deleted in the same commit (AC-8)
- Each commit adds or removes no await apart from awaiting an extracted helper and keeps every signing call inside the same withNonceLock scope (AC-18, D-04, D-NONCE-AUTHORITY-ALL)

### Phase 28: Lint-Zero & Real-Path Test Quality
**Goal**: The codebase is clean under `strictTypeChecked`, with zero errors, zero warnings, and zero inline disables in `src/`. No floating or misused promises remain, contract results are typed, and lint and format are enforced at commit time. The test suite proves money paths on the real mechanism: mechanism mocks are banned, property tests and a mutation baseline exist, and money-path coverage floors are measured on the rewritten suite.
**Depends on**: Phase 27
**Requirements**: QUAL-01, QUAL-02, QUAL-03, QUAL-06, QUAL-07, TOOL-08, TEST-06, TEST-07, TEST-08, TEST-09, TEST-10
**Success Criteria** (what must be TRUE):
  1. `npm run lint` reports zero errors and zero warnings under `strictTypeChecked` across `src/`, `test/`, `scripts/`, and `dashboard/`, with zero inline disables in `src/`, and every `lint:` commit has zero decision-trace diff. Every former floating or misused promise site is classified and fixed at its handler definition: no `await` is added inside handlers or poll loops in `lint:` commits, and listener identity is preserved, so the listener-count and same-block tests are unchanged.
  2. Contract calls use typed bindings with runtime asserts at money-math boundaries, and no `as number`/`as bigint` casts on results remain (OD-20); a RED test shows a wrong-typed result is rejected. `noUncheckedIndexedAccess` lands in its own commit. Type-coverage is ≥ 99% as a CI ratchet. Lefthook blocks a deliberately unformatted or lint-failing commit.
  3. The 30 `vi.mock('ethers')` files and the nonce/tx/MEV/exit mechanism mocks are rewritten as real-path tests, and a CI guard fails any `vi.mock` of a mechanism-set module. Dead, duplicate, and source-text tests are pruned with a per-file rationale, and the test counts reconcile.
  4. fast-check property tests cover minOut bounds, the fee clamp, env parsers, `priceMultiple`, `withNonceLock` interleavings, and at most one buy/sell per `chain:token`. Each property is shown to fail against a seeded mutant. A Stryker baseline for the money-math modules is recorded (OD-24).
  5. Per-glob coverage floors for buy, exit, anti-rug, nonce, and submission are set from post-rewrite measurement, ratchet-only, and enforced in CI.
**Waves**:
  - Wave 1: typed bindings, lint burn-down and promise sites, `noUncheckedIndexedAccess`, the type-coverage ratchet, lefthook.
  - Wave 2: mechanism-mock rewrite and the ban, plus pruning.
  - Wave 3: property tests and the Stryker baseline.
  - Wave 4: coverage floors measured on the rewritten suite and enforced.
**Conventions**: D-STOP-THE-LINE (a lint fix that would change money-path semantics, such as `||`→`??`, a removed guard, or an added `await`, is a finding, not a lint commit; a rewritten real-path test that goes RED on a money path is a finding, never fixed by weakening the test); D-NONCE-AUTHORITY-ALL (promise fixes keep lock scope and the census; interleaving properties run on the real lock); D-TEST-BOTH.
**Operator decisions**: Decided 2026-12-21 (SPEC interview round 2, recorded in plan 28-01): OD-20 typed-checked (card OD-20; D-22, implemented by D-03 to D-06), OD-23 strict-floors (card OD-23; D-23, floors stored per D-18) and OD-24 calc-modules-once (card OD-24; D-24, Stryker in a temporary copy per D-14). OD-4 and OD-5 stay as ruled in Phase 26.
**Moved here**: from Phase 31, the blocking CI steps for lint, the format check and type coverage (part of CI-01) and for the fake ban and the coverage floors (part of CI-02); from Phase 29, the test findings AUD-TESTI-031 to AUD-TESTI-034 (owner phase 28, 28-SPEC.md Interview Log round 1).
**Research flag**: Yes (typed-ABI approach per OD-20; `no-unnecessary-condition` policy for fail-closed branches per OD-4; StrykerJS vitest-runner compatibility with Vitest 5).
**Plans**: 56/56 plans complete in 56 sequential waves (executors commit one at a time on the main working tree). Wave gates: W1 28-13, W2 28-34, W3 28-45, W4 28-55. Operator stops (D-15): 28-02 old-scripts list, 28-51 won't-fix and unreachable-branch lists, 28-56 fork run. Shared executor rules: `28-EXECUTION-RULES.md`.

Plans:
**Wave 1**
- [x] 28-01-PLAN.md — Record the three operator decisions this phase works under as decided cards, write the CONTEXT/SPEC/ROADMAP/REQUIREMENTS traceability edits, and give the register tool a Phase 28 closure path and an operator won't-fix outcome (D-21).

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 28-02-PLAN.md — Record the phase-start test case counts, then put D-15 stop 1 to the operator: the ten finished one-time scripts, what still uses each, and a proposed answer.

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 28-03-PLAN.md — Carry out the operator's answer to the old-scripts list (AC-40): delete the approved files with the tests that only test them and every reference, keep the rest for R1.

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 28-04-PLAN.md — Install the tools D-13 and D-20 approve, put the lefthook pre-commit hook in place (format and empty-file jobs), add the blocking format CI step, clear the cross-spawn advisories, and copy the wave gate for this phase.

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 28-05-PLAN.md — Create the typed contract-read helper and convert every exit-domain read to it.

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 28-06-PLAN.md — Convert the buy path, resume, detection and the private approval to typed reads (typing commits only; the check comes in 28-08).

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 28-07-PLAN.md — Finish the typed reads: safety, anti-rug, the honeypot checker's revert results and the L1 fee oracle (typing commits only).

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 28-08-PLAN.md — Switch on OD-20's run-time check: the contract's raw answer is compared with what its declared type allows, and a bad answer becomes a failed read that is logged and, by role, alerted once.

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 28-09-PLAN.md — Add the number exception to the lint config, remove src/'s inline suppression comments, and fix the 30 promise sites in src/ and dashboard/src/ with the full 75-site list.

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 28-10-PLAN.md — Bring the three money-path folders exit, execution and submission to zero ESLint problems except no-unnecessary-condition.

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 28-11-PLAN.md — Bring the rest of src/ (anti-rug, safety, infra, detection, app, api, ops, config, chain, risk) to zero ESLint problems except no-unnecessary-condition.

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 28-12-PLAN.md — Fix every src/ index-access error ahead of the root flip, fix the dashboard's and switch the flag on in the dashboard project, and bring dashboard/src to zero lint problems.

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 28-13-PLAN.md — Run the W1 wave gate once on the end of the typed-read, contract-check, src lint and src/dashboard index work.

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 28-14-PLAN.md — Extend the existing real-path mock gate into the one fake-ban gate for all four suites, add the D-10 cast rule and a shrinking PENDING list, create the `must()` helper, and seed the AC-23 list.

**Wave 15** *(blocked on Wave 14 completion)*
- [x] 28-15-PLAN.md — Rewrite the exit engine's core unit files as real-path tests of the exit modules they name (63 cases in 7 files).

**Wave 16** *(blocked on Wave 15 completion)*
- [x] 28-16-PLAN.md — Rewrite the exit files about locks, the watchdog and anti-rug escapes as real-path tests (29 cases in 5 files) and close three S2 findings.

**Wave 17** *(blocked on Wave 16 completion)*
- [x] 28-17-PLAN.md — Rewrite the exit record and reconcile files as real-path tests (27 cases in 4 files) and close two S2 findings.

**Wave 18** *(blocked on Wave 17 completion)*
- [x] 28-18-PLAN.md — Rewrite the buy-path unit files as real-path tests (29 cases in 5 files) and close two S2 findings.

**Wave 19** *(blocked on Wave 18 completion)*
- [x] 28-19-PLAN.md — Rewrite the startup, resume, periodic-check, chain-restart and positions-helper files (35 cases in 5 files) and close two S2 findings.

**Wave 20** *(blocked on Wave 19 completion)*
- [x] 28-20-PLAN.md — Rewrite the MEV strategy, bundle, reconciliation and txManager files as real-path tests (54 cases in 5 files), fix the reconciliation-config assertion, and close four findings.

**Wave 21** *(blocked on Wave 20 completion)*
- [x] 28-21-PLAN.md — Rewrite the anti-rug unit files (50 cases in 5 files) and close two findings.

**Wave 22** *(blocked on Wave 21 completion)*
- [x] 28-22-PLAN.md — Rewrite the anti-rug integration, WebSocket reconnect and provider files (45 cases in 5 files), remove the happy-path mock provider, and close five findings.

**Wave 23** *(blocked on Wave 22 completion)*
- [x] 28-23-PLAN.md — Rewrite the first five API integration files (52 cases) and the API fixtures, and close two S2 findings.

**Wave 24** *(blocked on Wave 23 completion)*
- [x] 28-24-PLAN.md — Rewrite the remaining API files (41 cases in 5 files) and close AUD-TESTI-012.

**Wave 25** *(blocked on Wave 24 completion)*
- [x] 28-25-PLAN.md — Rewrite the kill-switch, pause, wallet-check and preflight-invocation files (37 cases in 5 files) plus preflightCli, and close three findings.

**Wave 26** *(blocked on Wave 25 completion)*
- [x] 28-26-PLAN.md — Rewrite the exit monitor, honeypot integration and liquidity-wait files (32 cases in 5 files) and close AUD-TESTI-010.

**Wave 27** *(blocked on Wave 26 completion)*
- [x] 28-27-PLAN.md — Rewrite the safety-bank, V3 ABI and Telegram listener files (47 cases in 7 files) and close AUD-TESTU-021.

**Wave 28** *(blocked on Wave 27 completion)*
- [x] 28-28-PLAN.md — Rewrite the eight preflight check files (53 cases).

**Wave 29** *(blocked on Wave 28 completion)*
- [x] 28-29-PLAN.md — Rewrite the config, registry and risk files (64 cases in 4 files) and the database test helpers and migrations, closing five findings.

**Wave 30** *(blocked on Wave 29 completion)*
- [x] 28-30-PLAN.md — Rewrite the one faking fork file, fix the fork-suite findings, settle WINDOWS.md entry 2, and bring the fork folder to lint and index cleanliness.

**Wave 31** *(blocked on Wave 30 completion)*
- [x] 28-31-PLAN.md — Fix the six harness findings and the rails env-loading finding, make the launch helpers work on a legacy-fee node, and prepare the IN-95 facts for the operator.

**Wave 32** *(blocked on Wave 31 completion)*
- [x] 28-32-PLAN.md — Replace the three dashboard source-text tests with render tests (D-20) and take them off the source-text allow-list.

**Wave 33** *(blocked on Wave 32 completion)*
- [x] 28-33-PLAN.md — Close the carried items left after the rewrites (R16) and the two findings that are about test hygiene rather than a single rewritten file (AUD-TESTU-008, AUD-TESTI-016).

**Wave 34** *(blocked on Wave 33 completion)*
- [x] 28-34-PLAN.md — Run the W2 wave gate once on the end of the test rewrite and check the fake list is complete.

**Wave 35** *(blocked on Wave 34 completion)*
- [x] 28-35-PLAN.md — Lint-clean and index-clean the gate and tooling scripts in scripts/ (pass 1, cond rule aside).

**Wave 36** *(blocked on Wave 35 completion)*
- [x] 28-36-PLAN.md — Lint-clean and index-clean the operator scripts and the old scripts the operator kept (pass 1, cond rule aside).

**Wave 37** *(blocked on Wave 36 completion)*
- [x] 28-37-PLAN.md — Lint, index and cast clean-up of the real-path triage tests for AUD-TX, AUD-BUY, AUD-ANTIRUG (pass 1, cond rule aside).

**Wave 38** *(blocked on Wave 37 completion)*
- [x] 28-38-PLAN.md — Lint, index and cast clean-up of the real-path triage tests for AUD-EXIT, AUD-DB, AUD-API, AUD-DASH, AUD-SCRIPTS, AUD-TESTI, AUD-ROOT (pass 1, cond rule aside).

**Wave 39** *(blocked on Wave 38 completion)*
- [x] 28-39-PLAN.md — Lint, index and cast clean-up of every real-path file outside triage/ (pass 1, cond rule aside).

**Wave 40** *(blocked on Wave 39 completion)*
- [x] 28-40-PLAN.md — Lint, index and cast clean-up of test/unit (pass 1, cond rule aside).

**Wave 41** *(blocked on Wave 40 completion)*
- [x] 28-41-PLAN.md — Finish pass 1 for test/: integration leftovers, rails, helpers and fixtures; make lib.ts index-clean; empty the PENDING map.

**Wave 42** *(blocked on Wave 41 completion)*
- [x] 28-42-PLAN.md — Switch noUncheckedIndexedAccess on for the root project in its own commit, then resolve every no-unnecessary-condition hit in src/ under D-11 and D-12, leaving src/ at zero lint problems.

**Wave 43** *(blocked on Wave 42 completion)*
- [x] 28-43-PLAN.md — Clean the remaining no-unnecessary-condition hits in scripts/ and test/, reach lint zero across the four folders, make the lint report and its CI step block, and turn on the lefthook lint job.

**Wave 44** *(blocked on Wave 43 completion)*
- [x] 28-44-PLAN.md — Add the per-folder type-coverage gate, raise every folder to at least 99% strict, store the floors and make the check a blocking CI step.

**Wave 45** *(blocked on Wave 44 completion)*
- [x] 28-45-PLAN.md — Run the W3 wave gate once after lint zero, the root flag and type coverage.

**Wave 46** *(blocked on Wave 45 completion)*
- [x] 28-46-PLAN.md — Write the six fast-check property tests of R10 on the real code, with the D-17 seed rule, and show each failing once against a deliberate break.

**Wave 47** *(blocked on Wave 46 completion)*
- [x] 28-47-PLAN.md — Run Stryker once over the six calculation modules in a throwaway clone and list every break no test noticed.

**Wave 48** *(blocked on Wave 47 completion)*
- [x] 28-48-PLAN.md — Close the unnoticed breaks in minOut.ts, infra/amounts.ts and risk/affordability.ts: a test for each that matters, a written reason for each that cannot.

**Wave 49** *(blocked on Wave 48 completion)*
- [x] 28-49-PLAN.md — Close the unnoticed breaks in gasMath.ts, strategyMath.ts and sellFloor.ts, then run Stryker once more over all six modules and record the scores.

**Wave 50** *(blocked on Wave 49 completion)*
- [x] 28-50-PLAN.md — Build the per-area coverage-floor gate, measure branch coverage once on the rewritten suites, classify every uncovered arm, and prepare both D-15 stop-2 lists.

**Wave 51** *(blocked on Wave 50 completion)*
- [x] 28-51-PLAN.md — D-15 stop 2: put the won't-fix list and the unreachable-branch list to the operator together, then record the answer.

**Wave 52** *(blocked on Wave 51 completion)*
- [x] 28-52-PLAN.md — Write the real-path tests that close the reachable coverage gaps in the buy and exit areas, until each is at least 90% of branches.

**Wave 53** *(blocked on Wave 52 completion)*
- [x] 28-53-PLAN.md — Close the reachable coverage gaps in the anti-rug, nonce and submission areas, until all five areas are at least 90%.

**Wave 54** *(blocked on Wave 53 completion)*
- [x] 28-54-PLAN.md — Store the coverage floors and make them a blocking CI step on one coverage run, finish any work the operator's stop-2 answer created, and prove the phase's closure criteria for findings, counts and lists.

**Wave 55** *(blocked on Wave 54 completion)*
- [x] 28-55-PLAN.md — Run the W4 wave gate once on the final code, with coverage on and the floors judged on that run.

**Wave 56** *(blocked on Wave 55 completion)*
- [x] 28-56-PLAN.md — D-15 stop 3: the operator runs the fork suite once on the final code commit; record it and sign off the validation map.

**Cross-cutting constraints:** <!-- gsd:generated -->
- D-02: this is the wave's one full run; no other plan in the wave runs the full suite, compares recordings or runs the gate checks
- Each rewritten case runs the real module it names, with everything below it real, and checks an RPC request, a signed transaction, a database row, an alert or a return value; no hand-built stand-in is cast to a src/, ethers or Flashbots type (AC-20, AC-22, D-08, D-10)
- The rewritten files leave the gate's PENDING map, and 28-FAKES-LIST.md (outcome, new path) and 28-PRUNE-LIST.md (deleted cases with their covering test, per-suite counts) are updated in the same commits (AC-23, AC-26, AC-27)
- Every non-null assertion in them is replaced by must() (no cast)
- Each file still asserts what it asserted, and the fixedBug/knownBug records that name these files keep passing check.ts --stage phase24 --through-wave D, run once in the last task
- No production code changes; an arm that shows a bug when reached is a finding (NAC-7)

### Phase 29: Remaining Findings, Relay Client & Dashboard
**Goal**: Every confirmed S2–S4 finding is fixed or closed by an operator decision, with nothing deferred automatically. `@flashbots/ethers-provider-bundle` is replaced by a fork-rehearsed in-repo relay client that sends identical requests on a single ethers instance. The dashboard is upgraded and hardened, and every operator script is either safe or gone. All of this runs under the Phase 28 real-path suite, with lint kept at zero.
**Depends on**: Phase 28
**Requirements**: AUDIT-07, DEPS-05, DASH-05, DASH-06, DASH-07, DASH-08, HYG-03, CLEAN-04 (the `LOG_LEVEL` part, D-53)
**Success Criteria** (what must be TRUE):
  1. In the register, every confirmed S2–S4 finding is either fixed or closed by an explicit operator won't-fix decision, and none was deferred automatically. Each fix has a RED-then-GREEN test (real-path for money-path code) that a separate reviewer re-ran, and any behavior change is a `behavior:` commit citing its decision ID.
  2. On the harness with relay HTTP faked, the in-repo client sends the same relay requests as the library for V2/V3 buys, sells, and multi-builder fanout: same method, params, signed bundle bytes, and `X-Flashbots-Signature`. The library and its ethers `overrides` are removed, there is a single ethers, `npm ci` runs without `--legacy-peer-deps`, and `getBundleStatsV2` is gone. Every bundle-signing path goes through `withNonceLock`, and the client meets the submission coverage floor.
  3. A fork rehearsal of buy→monitor→sell through the new client passes; it proves wiring, not inclusion. Relay auth is checked against the production relay with a no-capital call chosen at plan time, or the gap is carried explicitly to Phase 32.
  4. The dashboard is upgraded and hardened:
     - Dependencies are at latest, with TS 7 and lint at zero, and the UI still renders.
     - Contract tests fail when a field the UI reads changes.
     - A non-allowlisted `Host` is rejected, and an empty `DASHBOARD_HOST` never binds a LAN interface.
     - Logins are rate-limited.
     - A repeated emergency-sell produces exactly one sell, proven by a RED-then-GREEN real-path test through `withNonceLock`.
     - The bundle is served from an absolute path regardless of cwd.
  5. Every script in `scripts/` works or has been removed. Every signing script either goes through the nonce lock and kill-switch or is refused while a bot holds the single-instance lock, and tests prove it.
  6. `LOG_LEVEL` from `.env` is honored (CLEAN-04's `LOG_LEVEL` part) in a `behavior:` commit citing OD-10 that lands right after the OD-57 logger-level redaction, so a debug log never prints an unredacted key or token (moved from Phase 25 by Phase 24 ruling D-53).
**Waves**:
  - Wave 1: S2–S4 closure, money-path fixes first; the OD-57 logger-level redaction, then `LOG_LEVEL` (OD-10, D-53).
  - Wave 2: the relay client as its own isolated wave, after Wave 1 is verified: capture the library's requests, build the client, diff, remove the library, rehearse on the fork.
  - Wave 3: the dashboard upgrade and hardening. It is independent and may run alongside Waves 1–2.
  - Wave 4: scripts audit.
**Conventions**: D-STOP-THE-LINE (an S2–S4 that proves to be S0/S1 is re-surfaced and becomes a decimal phase); D-NONCE-AUTHORITY-ALL (bundle signing, emergency-sell, signing scripts); D-EVIDENCE-BAR (relay inclusion is closed only by the Phase 32 live roundtrip); D-FORK-REHEARSAL; D-ROLLBACK (the library is removed with no flag back); D-ENV-EXAMPLE [USER-BINDING] (Host allowlist and any new env); D-TEST-BOTH.
**Carried from Phase 24**: the 20 review IDs the 24-22..24-28 carried-item tables defer here (each `deferred` in 24-REVIEW-DISPOSITION.md with its reason): WR-09, WR-29, IN-01, IN-02, IN-03, IN-05, IN-16, IN-31, IN-32, IN-33, IN-34, IN-35, IN-37, IN-45, IN-46, IN-47, IN-52, IN-53, IN-56, IN-59; the Phase 29 remainders of IN-44 (the `text-loss` token and sticky header) and IN-49 (the dead `priceStale` declaration); and AUD-DB-041 (`npm run preflight` passes a Base or Arbitrum configuration that the boot refuses, D-258). Also carried by operator ruling D-669 (plan 24-31 fixed only the open round-2 criticals): the 61 round-2 review IDs deferred in 24-REVIEW-DISPOSITION.md (WR-58, WR-59, WR-60, WR-61, WR-62, WR-63, WR-64, WR-65, WR-69, WR-70, WR-72, WR-74, WR-76, WR-77, WR-78, WR-79, WR-80, WR-81, WR-82, WR-83, WR-84, WR-85, WR-86, WR-87, WR-88, WR-89, WR-90, WR-91, WR-92, WR-93, WR-94, WR-95, WR-96, WR-97, WR-98, WR-99, WR-100, IN-60, IN-61, IN-62, IN-63, IN-64, IN-65, IN-66, IN-68, IN-69, IN-70, IN-71, IN-72, IN-73, IN-74, IN-77, IN-78, IN-79, IN-80, IN-81, IN-82, IN-83, IN-84, IN-85, IN-88), with the rulings that only they carry out (D-624, D-626, D-627, D-628 dialog half, D-633, D-634) and the verifier items V1 NEW-1..3, V2 NEW-1..3, V3 NEW-1..4, V4 NEW-2..3, V5 NEW-2, V6 NEW-1, V6 NEW-4; V2 NEW-2 is the unused getTradeIdForPendingToken export in src/utils/db.ts, listed in the mocks of 29 test files on 38 lines (`grep -rl getTradeIdForPendingToken test | wc -l`, 2026-12-08). Also carried by operator ruling D-670 (Phase 24 gates after 24-31): the round-3 review items WR-102, IN-89, IN-90, IN-91, IN-92 and IN-93 (each `deferred` in 24-REVIEW-DISPOSITION.md; IN-89 extends IN-60, IN-90 extends WR-58).
**Moved to Phase 28**: the test findings AUD-TESTI-031 to AUD-TESTI-034 (28-SPEC.md Interview Log round 1; owner phase 28).
**Operator decisions**: Reconfirm the OD-2 client design before Wave 2. OD-8 and the DASH-07 cards before Wave 3. Won't-fix decisions for any AUDIT-07 item that is not fixed. OD-10 honor-after-redaction, right after the OD-57 logger-level redaction (moved from Phase 25 by Phase 24 ruling D-53).
**Research flag**: Yes (current Flashbots relay/builder JSON-RPC surface and a no-capital auth check; per-finding research for the S2–S4 items).
**Plans**: TBD
**UI hint**: yes

### Phase 30: Hardhat 3 & ETH Checker Redeploy
**Goal**: The contracts package runs Hardhat 3 with only Ignition, Verify, and Keystore, pinned deterministic profiles, the `chain-1` record untouched, Slither/Mythril gates, a keystore deployer, and the fork suite green. Then the hardened `HoneypotChecker` (18-REVIEW-FIX plus latest OpenZeppelin) is deployed to ETH mainnet at a new, verified, re-audited address and validated read-only. Only after that is it wired into the committed config and preflight. The high-stakes-ops protocol applies end to end.
**Depends on**: Phase 29 (the contracts package comes from Phase 25; this phase is sequenced after every bot-side change so the fork suite is stable)
**Requirements**: HH-02, HH-03, HH-04, HH-05, TEST-11, HONEY-13, HONEY-14
**Success Criteria** (what must be TRUE):
  1. The Hardhat 3 toolchain is proven:
     - `evmVersion` and the optimizer are pinned identically in the `default` and `production` profiles, which produce identical bytecode.
     - Ignition v3 reads `chain-1` on a copy, leaving `deployed_addresses.json` and `journal.jsonl` byte-identical, and the original still hash-matches the SAFE-01 manifest.
     - Slither/Mythril fail on medium+ findings, shown with a violating fixture.
     - The deployer key comes from the keystore, and the default config has no mainnet network.
     - The fork suite passes on Hardhat 3 with the `ALLOW_REAL_MAINNET` tripwire intact.
  2. With OpenZeppelin bumped to latest on the 18-REVIEW-FIX source, the fork suite, Slither, and Mythril pass on the exact bytecode to be deployed. The contractual re-audit leaves no medium+ finding open.
  3. A Sepolia rehearsal of the full procedure succeeds before any mainnet action. The mainnet deploy then runs as an operator checkpoint:
     - step by step, with address checks
     - from the keystore deployer
     - under a new Ignition deployment id that leaves `chain-1` untouched
     - with no bot process holding the single-instance lock, if the deployer is the bot wallet

     The on-chain artifacts are the deploy tx hash, the address, and Etherscan-verified source, and the deployed runtime bytecode equals the audited build.
  4. Read-only `eth_call` validation on mainnet returns the correct verdict for known-good and known-honeypot tokens on V2 and V3 before any config change. Only then do the committed config default and the preflight code-at-address check switch to the new address. `npm run preflight` passes, and the old address `0x8243dBeA…13eD` is documented as retired.
**Waves**:
  - Wave 1: Hardhat 3 migration, pinned profiles, `chain-1` check on a copy, Slither/Mythril, keystore, fork suite.
  - Wave 2: OpenZeppelin bump to latest and the re-audit on the deploy bytecode.
  - Wave 3: Sepolia rehearsal.
  - Wave 4: mainnet deploy (operator checkpoint) and Etherscan verification.
  - Wave 5: read-only `eth_call` validation.
  - Wave 6: config switch, preflight update, retirement note.
**Conventions**: D-EVIDENCE-BAR (closure requires the on-chain artifacts); D-STOP-THE-LINE (any `chain-1` mutation, new medium+ finding, or validation anomaly halts the phase and is diagnosed, never marked "non-blocking"); D-ROLLBACK (the switch is a committed default with no runtime flag back to the old checker; a revert is a git revert of the config commit); D-NONCE-AUTHORITY-ALL (deployer signing never overlaps a bot process on the same wallet); D-FORK-REHEARSAL; the high-stakes-ops protocol.
**Operator decisions**: OD-1 is resolved: pin 5.4.0 until this phase, then bump to latest in Wave 2. OD-22 before Wave 1. The validation token corpus (known-good and known-honeypot, V2 and V3) and deployer funding before Wave 3.
**Research flag**: Yes (Hardhat 3 fork flags, `edr-simulated` vs a spawned `node --fork`; Ignition v3 against the v2-era `chain-1` journal, including whether `migrate` is needed; slither/crytic-compile with HH3 build-info per crytic-compile #629; the HH3 Ignition/Verify deploy flow; the validation corpus; the re-audit scope).
**Plans**: TBD

### Phase 31: Blocking CI Gates & Docs
**Goal**: Every quality gate blocks in CI at a zero baseline with no allowlists, and the supply chain is guarded. The operator, coming back after months away, can cold-start from the README, architecture doc, ADRs, and a runbook that CI keeps honest.
**Depends on**: Phase 30 (every gate baseline is at zero; the docs reflect the final start command and the new checker address)
**Requirements**: CI-01, CI-02, CI-03, DOCS-01, DOCS-02, DOCS-03, DOCS-04
**Success Criteria** (what must be TRUE):
  1. CI blocks on two sets of gates, each at a zero baseline with no allowlist:
     - Static: format check, lint (`--max-warnings 0`), TS 7 type-check, knip, dependency-cruiser, type-coverage.
     - Test: unit, integration, money-path coverage floors, the mock-path and mechanism-mock guards, the real-Node import smoke.

     A deliberately violating change fails each gate.
  2. The supply chain is guarded:
     - `npm audit --omit=dev` and `npm audit signatures` both block.
     - A weekly scheduled prod audit runs.
     - The full-history gitleaks scan is clean, and a CI secret scan blocks.
     - Dependabot is configured (grouped, with a cooldown).
  3. `docs/ARCHITECTURE.md` documents the module map, the dependency-direction rules, and the invariants: nonce authority, private snipes, fail-closed checker, single anti-rug listener, exit mutex, schema version, and persisted kill-switch. ADRs in `docs/adr/` capture the load-bearing decisions, with rationale moved out of code comments before those comments are removed.
  4. The README supports a cold start: setup, an env reference CI checks against the config schema, start/stop/preflight/pause/resume, and an explicit "there is no dry-run mode" warning. The runbook in `docs/operations/` is current, and CI fails if the runbook names an `npm run X` that does not exist.
**Waves**:
  - Wave 1: flip each static and test gate to blocking (each already at zero), with a violating-change proof for each.
  - Wave 2: supply-chain guards.
  - Wave 3: architecture doc and ADR backfill.
  - Wave 4: README, runbook, and the CI checks for the env reference and `npm run` names.
**Conventions**: D-NONCE-AUTHORITY-ALL and D-EVIDENCE-BAR (recorded as ADRs); D-ENV-EXAMPLE [USER-BINDING] (the env reference, `.env.example`, and the config schema agree); D-STOP-THE-LINE.
**Moved to Phase 28**: the blocking CI steps for lint, the format check and type coverage (part of CI-01) and for the fake ban and the coverage floors (part of CI-02) are added by Phase 28 (28-SPEC.md R13); this phase keeps the rest of CI-01 and CI-02.
**Operator decisions**: none open; OD-13 was ruled in Phase 25 (Node 26 only; card OD-13, D-10).
**Research flag**: No (the versions are verified and the gate order is specified).
**Plans**: TBD

### Phase 32: Re-Entry Gate (Fork Rehearsal & Live ETH Roundtrip)
**Goal**: The rebuilt bot is proven with real capital. That means a fork rehearsal on the final entry point, runtime, and new checker; a clean re-entry pre-flight; and one small real-capital buy→monitor→sell on ETH mainnet with on-chain artifacts. Once that passes, the bot may return to service.
**Depends on**: Phase 31 (everything)
**Requirements**: LIVE-01, LIVE-02, LIVE-03
**Success Criteria** (what must be TRUE):
  1. A fork rehearsal of the full buy→monitor→sell lifecycle passes on the final entry point and runtime, using the new ETH checker.
  2. The re-entry pre-flight passes:
     - It runs in a fresh shell with no `ALLOW_REAL_MAINNET`, `*FORK*`, or temp `DB_PATH` leftovers, and the env fingerprint is checked.
     - The live DB is backed up with `db.backup()` before the first boot on new code. That pre-migration backup is the only way back to v6.17, which has no newer-schema guard, so the v6.17 build is never pointed at a migrated (schema 8) DB.
     - `npm run preflight` is green.
     - The bot boots paused, and listeners, anti-rug arming, and the single-instance lock are verified before resume.
     - OD-19 and OD-13 are decided and recorded.
  3. One small real-capital buy→monitor→sell on ETH mainnet completes through the final submission path (the in-repo relay client) and the new checker. It leaves on-chain artifacts: tx hashes, the DB `amount_out`, and pino excerpts. The wallet ends flat with no stranded state: no open position, no pending nonce, and no orphaned intent row (if CAP-14 introduced one).
  4. Every anomaly in the live run is diagnosed before the item is marked passed, never written off as "non-blocking". A capital anomaly spawns a decimal phase under D-STOP-THE-LINE, and the bot stays off until it closes.
**Waves**:
  - Wave 1: fork rehearsal.
  - Wave 2: re-entry pre-flight and paused boot.
  - Wave 3: the live roundtrip as an operator checkpoint.
**Conventions**: D-EVIDENCE-BAR; D-STOP-THE-LINE; D-NONCE-AUTHORITY-ALL (live signing goes through `withNonceLock`, and the single-instance lock is verified); D-FORK-REHEARSAL; D-ROLLBACK (a revert is the v6.17 tag plus the pre-boot DB backup, never a runtime fallback flag); the high-stakes-ops protocol (address checks, step-by-step verification).
**Operator decisions**: OD-13 is already ruled (Node 26, in Phase 25; card OD-13, D-10). OD-19 (anti-rug dry-run state at re-entry) before resume.
**Research flag**: Yes (review the live-proof procedure against the high-stakes-ops convention).
**Plans**: TBD

## Operator Decision Index (v7.0)

Undecided behavior-changing items default to "keep current behavior", per the milestone contract. The exception is S0/S1 capital findings: they cannot sit on the default, and they block the re-entry gate. Full context: [research/SUMMARY.md § Open Operator Decisions](research/SUMMARY.md).

| OD | Decision | Needed by |
|----|----------|-----------|
| OD-1 | OpenZeppelin version | **Resolved (operator, 2026-11-06):** pin 5.4.0 until Phase 30, then bump to latest there with the redeploy (Wave 2). |
| OD-2 | Flashbots library replacement | Decided at scoping (replace; DEPS-05). Interim `overrides` from Phase 25. Client design reconfirmed before Phase 29 Wave 2. |
| OD-3 | axios → native `fetch` | Phase 25 (default: keep axios 1.21; DEPS-F1) |
| OD-4 | Inline `eslint-disable` policy | **Ruled in Phase 26 (SPEC R2 and interview round 2, D-09, D-10; no card, D-19):** in `src/` inline config is off and unused directives are reported; a rule that clashes with a deliberate fail-closed guard is handled only by a config-level exception with a written reason, never by deleting the guard. In `test/`, `scripts/` and `dashboard/src` an inline disable is allowed only with a written reason (`// eslint-disable-next-line <rule> -- <reason>`), unused directives reported as in `src/` (D-09). D-10 exception: the plain-JS files in lint scope get only the untyped rules (typescript-eslint `disableTypeChecked` for `**/*.{cjs,mjs,js}`), because typed rules need `allowJs`, which the SPEC leaves to Phase 28. |
| OD-5 | `require-await` policy | **Ruled in Phase 26 (SPEC R2 and interview round 2; no card, D-19):** `require-await` is off in the config with the written reason "async marks the rejection channel"; `async` is never stripped where callers use `.catch`. |
| OD-6 | Floating-promise / `unhandledRejection` policy | Phase 24 discussion (before Wave A) |
| OD-7 | ESM for the bot | Decided at scoping; the stay-CommonJS fallback is re-ruled only if Phase 26 hits a blocker |
| OD-8 | Dashboard scope | Before Phase 29 Wave 3 |
| OD-9 | `raceTelemetry.ts` keep or delete | **Ruled in Phase 24 (D-53):** delete-after-audit, in the Phase 25 Wave 3 dead-code sweep, unless the Phase 32 OD-19 discussion wants it rebuilt. |
| OD-10 | Honor `LOG_LEVEL` from `.env` | **Ruled in Phase 24 (D-53):** honor-after-redaction; moved from Phase 25 to Phase 29, right after the OD-57 logger-level redaction. |
| OD-11 | H1/H2 single per-chain WS owner | Phase 24 discussion (before Wave C); re-surfaced if confirmed in Phase 23 |
| OD-12 | Money-path function decomposition | **Ruled in Phase 27 (card OD-12, D-24):** decompose; money-path functions only after the AC-15 list is approved |
| OD-13 | Node runtime | **Ruled in Phase 25 (D-10, card OD-13):** Node 26 everywhere (local, tests, CI): 26.15.0 in `.nvmrc`, `engines` ≥ 26.15.0; the operator chose the 26.15.0 security release over the planned 26.14.0. Phase 26 tests Node 26 only. |
| OD-14 | Private-sell minOut | Phase 24 discussion (before Wave C) |
| OD-15 | Buy minOut on quote failure | Phase 24 discussion (before Wave B) |
| OD-16 | Telegram allowlist default and AND/OR semantics | Phase 24 discussion (before Wave B) |
| OD-17 | Nonce-lock head-of-line policy and re-entrancy detection | Phase 24 discussion (before Wave A) |
| OD-18 | Write-ahead intent row + `synchronous=FULL` (schema 7→8) | Phase 24 discussion (before Wave B) |
| OD-19 | Anti-rug 7-day dry-run state at re-entry | Before resume in Phase 32 |
| OD-20 | Typed contract bindings approach | **Ruled in Phase 28 (card OD-20; D-22 with D-03 to D-06):** typed-checked; result types from the ABI text through abitype, and a result of the wrong type or out of range is a failed read, logged and alerted. |
| OD-21 | Track `ignition/deployments/` in git | Phase 22 Wave 1, after the backup verifies |
| OD-22 | Deployer key out of `.env` (keystore) | Before Phase 30 Wave 1 |
| OD-23 | Strictness target and coverage floors | **Target ruled in Phase 26 (D-03; no card, D-19):** `strictTypeChecked`, with typescript-eslint pinned to an exact version. Phase 28 keeps the rest: `noUncheckedIndexedAccess`, type-coverage and the coverage floors. **The rest ruled in Phase 28 (card OD-23; D-23, D-18):** strict-floors; `noUncheckedIndexedAccess` on, type coverage at least 99% per folder, at least 90% branch coverage per money-path area, floors rounded down and only rising. |
| OD-24 | Stryker mutation-testing scope | **Ruled in Phase 28 (card OD-24; D-24, D-14):** calc-modules-once; one run over the six calculation modules, the gaps closed once, one final run; nothing in CI. |
| OD-25 | Risk defaults and other inventory thresholds | Surfaced in Phase 22; ruled in the Phase 24 discussion if anything is to change |
| OD-63 | Env contract (typed schema) | **Ruled in Phase 27 (card OD-63, D-25):** typed-schema; implemented on zod 4.6.7 (D-05 to D-07) |
| OD-80 | Poll-loop overlap | **Ruled in Phase 27 (card OD-80, D-26):** the D-33 skip rule for every repeating async loop |

## Progress

| Milestone | Phases | Status | Shipped |
|-----------|--------|--------|---------|
| v6.16 Production-Ready Multi-Chain MEV Sniper | 1–16 (55 plans) | ✅ Complete | 2026-04-14 |
| v6.17 Defensive Hardening for Live Mainnet | 17–21 + 21.1/21.2/21.3 (69 plans) | ✅ Complete (ETH-first) | 2026-05-29 |
| v7.0 Full Audit & Modernization | 22–32 (11 phases; plans TBD) | 🚧 In progress (0/11 phases) | — |

**v7.0 execution order:** 22 → 23 → … → 32. Any decimal insertions run between their integers.

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 22. Safety Rails & Audit | 29/29 | Complete | 2026-11-09 |
| 23. Test Safety Net (Harness, Triage, Characterization) | 33/33 | Complete    | 2026-11-12 |
| 24. Capital-Safety Fixes | 31/31 | Complete    | 2026-12-08 |
| 25. Behavior-Neutral Cleanup & Dependencies | 26/26 | Complete    | 2026-12-10 |
| 26. Toolchain & ESM | 16/16 | Complete    | 2026-12-14 |
| 27. Domain Restructure & Runtime Seams | 35/35 | Complete    | 2026-12-21 |
| 28. Lint-Zero & Real-Path Test Quality | 56/56 | Complete    | 2026-12-23 |
| 29. Remaining Findings, Relay Client & Dashboard | 0/TBD | Not started | - |
| 30. Hardhat 3 & ETH Checker Redeploy | 0/TBD | Not started | - |
| 31. Blocking CI Gates & Docs | 0/TBD | Not started | - |
| 32. Re-Entry Gate (Fork Rehearsal & Live ETH Roundtrip) | 0/TBD | Not started | - |

Per-phase detail for shipped milestones lives in the `milestones/` archives.

---
*Last updated: 2026-11-06 — v7.0 roadmap revised to 11 phases (22–32) at operator request (same scope + AUDIT-07; risk isolation at the wave/plan/commit level); 100/100 requirements mapped; v6.16/v6.17 groupings preserved.*
