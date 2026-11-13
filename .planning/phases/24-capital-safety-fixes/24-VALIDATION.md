---
phase: "24"
slug: "capital-safety-fixes"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-11-13"
---

# Phase 24 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `24-RESEARCH.md` § Validation Architecture; the planner fills the per-task rows.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 4.1.1, projects `unit`, `integration`, `realpath`, `fork` |
| **Config file** | `vitest.config.*` (projects; fork uses `test/rails/setup-fork.cjs` and `test/fork/setup.ts`) |
| **Quick run command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"; node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage/<ID>.test.ts` |
| **Triage flip gate (AC-06)** | `node node_modules/vitest/vitest.mjs run --project realpath test/realpath/triage --reporter=json --outputFile=<tmp>`, then the flip checker |
| **Full suite command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"; node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "<backup>/MANIFEST.json" --require-ledger --expect-projects unit,integration,realpath -- node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=json --outputFile=<tmp>` |
| **Fork command (operator only)** | one line in the operator's own shell: set `ETH_FORK_RPC_URL` (archive access), then the same wrapper around `npm run test:fork` |
| **Estimated runtime** | quick ~5–30 s per triage file; full suite ~200 s (210 files at the end of Phase 23) |

Node 22.16.0 is always run by absolute path. Never `nvm use`. Never boot `src/main.ts` or `src/bot.ts` to test.

---

## Sampling Rate

- **After every task commit:** the finding's own triage file (quick command), plus `scripts/revert-proof.ts --check` for the wave's already-fixed findings.
- **After every fix (`behavior:`) commit:** the AC-06 triage flip gate.
- **After every plan:** `npx tsc --noEmit`, `npm run check:census`, `check:commits`, `check:recordings-compared`, `check:realpath-mocks`.
- **After every wave:** the full railed suite under `verify-prod-untouched`, every check above, `check.ts --stage phase24` on the merged tree, and the independent R2 re-run by an agent that wrote none of that wave's fixes, in a clean checkout, with its output committed under the phase directory.
- **Before `/gsd-verify-work`:** all of the above green.
- **Max feedback latency:** 30 s for the per-task quick command.

---

## Per-Task Verification Map

Requirement-level map from research. The planner replaces each row with task IDs (`24-NN-MM`) and threat refs.

| Requirement | Behavior | Test Type | Automated Command / File | File Exists | Status |
|-------------|----------|-----------|--------------------------|-------------|--------|
| CAP-01 | Landed buy held and armed after a post-submit error (V2, V3, deliberate) | realpath | `test/realpath/triage/AUD-BUY-002.test.ts`, `AUD-BUY-001.test.ts` (converted) | ✅ RED today | ⬜ pending |
| CAP-02 | No `amountOutMin = 0` reaches the broadcaster | realpath | `triage/AUD-BUY-003.test.ts` + new deliberate-leg case | ✅ / ❌ new case | ⬜ pending |
| CAP-03 | Private sells carry the OD-14 floor | realpath + fork | `triage/AUD-EXIT-001.test.ts`; OD-14 replay (V2 HORSE, V3 rug per D-55, LADYS) | ✅ / ❌ replay | ⬜ pending |
| CAP-04 | One `chain:token` → one submission; k+1 events at cap k → k buys | realpath | `triage/AUD-BUY-004.test.ts`, `AUD-BUY-010.test.ts` + AC-29 address-case and two-chain cases | ✅ / ❌ new | ⬜ pending |
| CAP-05 | Crash classes fixed at source; global handler alerts and shuts down once | realpath (railed children) | `triage/AUD-ANTIRUG-002`, `AUD-API-008`, `AUD-TX-009`, `AUD-BUY-005` + global-handler and AC-20 tests | ✅ / ❌ new | ⬜ pending |
| CAP-06 | Invalid numeric env fails boot through one parser | unit + realpath env matrix | `triage/AUD-DB-001.test.ts`, `test/realpath/env/envMatrix.test.ts`, parser unit tests | ✅ / ❌ new | ⬜ pending |
| CAP-07 | Monitor arms without an initial price; retries and alerts | realpath | `triage/AUD-EXIT-002.test.ts` | ✅ | ⬜ pending |
| CAP-08 | Decimals 0/6/9/18 correct; entry price 0 rejected | realpath + fork (UFV-09) | `triage/AUD-EXIT-003.test.ts`, `AUD-EXIT-015.test.ts` | ✅ | ⬜ pending |
| CAP-09 | Empty allowlist denies; explicit mode behaves as ruled | realpath | `triage/AUD-BUY-006.test.ts` | ✅ | ⬜ pending |
| CAP-10 | Nested acquire throws; bounded wait alerts and removes the waiter | realpath | `triage/AUD-TX-001.test.ts`, `AUD-TX-003.test.ts` + AC-22/AC-23 cases | ✅ / ❌ new | ⬜ pending |
| CAP-11 | Anti-rug sell signed before the next buy attempt; arrival order kept | realpath | `triage/AUD-TX-003.test.ts`, `AUD-EXIT-014.test.ts` + AC-24 two-sell case | ✅ / ❌ new | ⬜ pending |
| CAP-12 | Dashboard Stop/Start keeps anti-rug armed | realpath (real boot) | `triage/AUD-API-002.test.ts` | ✅ | ⬜ pending |
| CAP-13 | N reconnects → one provider, baseline listener counts, a rug log during a disconnect acted on once | realpath | `triage/AUD-ANTIRUG-001`, `-002`, `-025`, `AUD-BUY-008` + AC-42/AC-43 cases | ✅ / ❌ new | ⬜ pending |
| CAP-14 | Kill at four points → one tracked position or none | realpath (railed children) | `triage/AUD-DB-004.test.ts` + kill-point test | ✅ / ❌ new | ⬜ pending |
| CAP-15 | Approvals private, fee-capped, under the lock | realpath | `triage/AUD-EXIT-004.test.ts` + approve-at-buy case | ✅ / ❌ new | ⬜ pending |
| CAP-16 | Deleted functions and imports absent | realpath (static) | `triage/AUD-BUY-007.test.ts`; `npm run check:census` | ✅ | ⬜ pending |
| CAP-17 | Register: zero confirmed S0/S1 outside fixed/verified/escalated | tool | `.planning/audit/tools/check.ts --stage phase24` (new) | ❌ W0 | ⬜ pending |
| CAP-18 | Second process refused under a different user/HOME/USERPROFILE/cwd; force-kill recovery | integration (railed children) | `test/integration/processLock.test.ts` + AC-25 env cases | ✅ / ❌ new | ⬜ pending |
| R2 | RED→GREEN twice per finding, with a labelled failure | tool | `scripts/revert-proof.ts <ID>` | ❌ W0 | ⬜ pending |
| R8 | UFV-01..09 and the OD-14 replay at pinned blocks | fork | `npm run test:fork` (operator) | partial (files exist, never run) | ⬜ pending |
| R9 | Real-DB-copy migration for every new schema version | tool | `scripts/check-real-db-migration.ts` under the wrapper | ❌ | ⬜ pending |
| R11 | Signing-site census at every gate | tool | `npm run check:census` | ✅ | ⬜ pending |
| R12 | No probe file in OS temp after return, throw or kill (D-51) | realpath (railed child) | new test | ❌ | ⬜ pending |
| R13 | A sentinel key/token is never logged or sent, in any encoding (D-50) | realpath | new test | ❌ | ⬜ pending |
| D-54 | Preflight never writes the live database (no pragma, `user_version` or migration write); it reports a pending upgrade | realpath / integration (railed child on a temp DB copy, byte-compared before and after) | new test | ❌ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `.planning/audit/inputs/phase24-population.json` and `check.ts --stage phase24` with self-test cases (AC-01..AC-08)
- [ ] `scripts/revert-proof.ts` with a self-test on a throwaway repo (AC-09..AC-15), proven once on a real finding (worktree vs in-place, research Open Question 5)
- [ ] `test/realpath/harness/fixedBug.ts` helper and the AC-06 flip checker
- [ ] Shared env parser module with unit tests (no consumers yet)
- [ ] 14 candidate triage tests or NOT-A-BUG records (R3, before any fix that touches a candidate)
- [ ] Rulings recorded in every card and OPERATOR-DECISIONS.md, and new IDs registered (incl. D-54's finding and card), before any fix commit that cites them
- [ ] Fork replay test files for OD-14 (V2 HORSE, V3 rug, LADYS), the D-34 taxed token and D-42 V3 lock prevalence; `hardhat_reset` failure made fatal (AC-52)
- [ ] V3 rug fixture captured into `test/fork/fixtures/rugs/` (D-55), or a gap notice to the operator

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Fork run: UFV-01..09 and the OD-14 replay | R8, CAP-03, CAP-08, D-49 | Needs the operator's archive RPC URL, which holds an API key; the URL stays in the operator's shell | Operator sets `ETH_FORK_RPC_URL` in their own shell and runs the single-line fork command under `verify-prod-untouched`; the output is committed |
| Any archive-node lookup for the V3 rug fixture | D-55 | Same API key | Operator runs the single-line capture command the plan provides |
| Closing `npm run preflight` on the real `.env` | R10, D-54 | Real `.env` and live database; read-only after D-54 | Operator takes a fresh backup, runs the single-line preflight, and confirms it reports without writing (DB files byte-identical before and after) |
| Deliberate-buy typed confirmation in a real terminal | D-24, D-26 | Needs an interactive TTY | Covered by an automated non-TTY refusal test; the TTY prompt is checked by the operator only when a deliberate buy is actually run |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30 s for the per-task quick command
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
