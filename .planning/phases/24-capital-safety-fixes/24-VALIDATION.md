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

- **After every task commit:** the finding's own triage file (quick command).
- **After every fix (`behavior:`) commit:** the AC-06 triage flip gate (and the census after any change near a signing call).
- **After every plan:** `npx tsc --noEmit`, `npm run check:census`, `check:commits`, `check:recordings-compared`, `check:realpath-mocks`, and the R2 proof of each finding the plan fixed, run at that finding's own last fix commit (`scripts/revert-proof.ts <ID>`, D-56).
- **After every wave:** the full railed suite under `verify-prod-untouched` at the gate head (AC-11: every earlier fix still holds), every check above, `check.ts --stage phase24` on the merged tree, and the independent R2 re-run by an agent that wrote none of that wave's fixes, each finding proven at its own last fix commit in a fresh worktree, with its output committed under the phase directory.
- **Before `/gsd-verify-work`:** all of the above green.
- **Max feedback latency:** 30 s for the per-task quick command.

---

## Per-Task Verification Map

Requirement-level map, filled by the planner with the plans that implement and prove each row (task-level commands are in each plan's `<verify>`; per-finding plan assignments are in `24-FIX-PROTOCOL.md` section 12). Threat refs are `T-24-1<plan><nn>` in each plan (for example `T-24-10501` is plan 24-05's first threat), plus `T-24-SC`.

| Requirement | Behavior | Test Type | Automated Command / File | Plans | Status |
|-------------|----------|-----------|--------------------------|-------|--------|
| CAP-01 | Landed buy held and armed after a post-submit error (V2, V3, deliberate), including a real SQLite write fault and a late landing after a throw | realpath | `triage/AUD-BUY-002.test.ts` (V2 and V3 claims, DB-write fault via a trigger on the temp DB), `AUD-BUY-020.test.ts`, `AUD-BUY-001.test.ts` (converted) | 24-10, 24-13 | ⬜ pending |
| CAP-02 | No `amountOutMin = 0` reaches the broadcaster | realpath + unit | `triage/AUD-BUY-003.test.ts` (incl. the deliberate private-leg and public-leg claims), `test/unit/minOut.test.ts` | 24-11 | ⬜ pending |
| CAP-03 | Private sells carry the OD-14 floor; a routine sell with no usable sell quote is not sent (never a 0 floor) | realpath + fork | `triage/AUD-EXIT-001.test.ts` (incl. the no-sell-quote claims); `test/fork/phase24/od14-sell-floor-replay.fork.test.ts` (V2 HORSE, V3 rug per D-55, LADYS) | 24-04, 24-16 | ⬜ pending |
| CAP-04 | One `chain:token` → one submission; k+1 events at cap k → k buys | realpath | `triage/AUD-BUY-004.test.ts`, `AUD-BUY-010.test.ts`, `test/realpath/buyClaim.test.ts` | 24-10 | ⬜ pending |
| CAP-05 | Crash classes fixed at source; global handler alerts and shuts down once | realpath (railed children) + unit | `triage/AUD-TX-009`, `AUD-BUY-005`, `AUD-API-008`, `AUD-ANTIRUG-002`; `test/realpath/globalRejection.test.ts`; `test/unit/mainStartup.test.ts` | 24-05, 24-06, 24-07 | ⬜ pending |
| CAP-06 | Invalid numeric env fails boot through one parser | unit + realpath env matrix | `test/unit/envNumber.test.ts`, `test/unit/envExampleSpecs.test.ts`, `triage/AUD-DB-001.test.ts`, `test/realpath/env/envMatrix.test.ts`, `test/realpath/preflightKeys.test.ts` | 24-02, 24-09, 24-14 | ⬜ pending |
| CAP-07 | Monitor arms without an initial price; retries and alerts | realpath | `triage/AUD-EXIT-002.test.ts`, `AUD-EXIT-005.test.ts` | 24-17 | ⬜ pending |
| CAP-08 | Decimals 0/6/9/18 correct; entry price 0 rejected | realpath + fork (UFV-09) | `triage/AUD-EXIT-003.test.ts`, `AUD-EXIT-015.test.ts`, `test/realpath/exitPricing.test.ts`; `test/fork/phase24/ufv09-price-probe.fork.test.ts` | 24-04, 24-17 | ⬜ pending |
| CAP-09 | Empty allowlist denies; explicit mode behaves as ruled | realpath | `triage/AUD-BUY-006.test.ts` | 24-11 | ⬜ pending |
| CAP-10 | Nested acquire throws; bounded wait alerts and removes the waiter | realpath | `triage/AUD-TX-001.test.ts`, `test/realpath/nonceLock.test.ts` (AC-22/AC-23) | 24-05, 24-12 | ⬜ pending |
| CAP-11 | Anti-rug sell signed before the next buy attempt; arrival order kept | realpath | `triage/AUD-TX-003.test.ts`, `AUD-EXIT-014.test.ts`, `test/realpath/nonceLock.test.ts` (AC-24) | 24-05 | ⬜ pending |
| CAP-12 | Dashboard Stop/Start keeps anti-rug armed | realpath (real boot) | `triage/AUD-API-002.test.ts`, `test/realpath/wsOwner.test.ts` (Stop/Start) | 24-18 | ⬜ pending |
| CAP-13 | N reconnects → one provider, baseline listener counts, a rug log during a disconnect acted on once; the old loops' alerts, broadcasts, heartbeat and backfill kept | realpath + integration | `triage/AUD-ANTIRUG-001`, `-002`, `-025`, `-008`, `AUD-BUY-008`; `test/realpath/wsOwner.test.ts` (AC-42, AC-43); `test/integration/anti-rug/wsReconnectBackfill.test.ts` (re-targeted) | 24-07, 24-18, 24-19 | ⬜ pending |
| CAP-14 | Kill at four points → one tracked position or none, including a buy mined only after the restart (KP3-late); an intent is never resolved not-landed while its window is open | realpath (railed children) | `triage/AUD-DB-004.test.ts`, `test/realpath/buyIntentKillPoints.test.ts`, `test/realpath/buyShutdownDrain.test.ts` | 24-10 | ⬜ pending |
| CAP-15 | Approvals private, fee-capped, under the lock | realpath | `triage/AUD-EXIT-004.test.ts`, `AUD-BUY-029.test.ts`, `AUD-EXIT-024.test.ts` | 24-16 | ⬜ pending |
| CAP-16 | Deleted functions and imports absent | realpath (static) + tool | `triage/AUD-BUY-007.test.ts`; `npm run check:census` (floor 22) | 24-11 | ⬜ pending |
| CAP-17 | Register: zero confirmed S0/S1 outside fixed/verified/escalated | tool | `.planning/audit/tools/check.ts --stage phase24 [--through-wave W]` | 24-01, 24-02, 24-03, gates 24-08/24-15/24-20, 24-21 | ⬜ pending |
| CAP-18 | Second process refused under a different user/HOME/USERPROFILE/cwd; force-kill recovery | realpath (railed children) + integration | `triage/AUD-TX-026.test.ts`, `test/integration/processLock.test.ts` (AC-23d moved to the machine-wide folder) | 24-06 | ⬜ pending |
| R2 | RED→GREEN twice per finding at its own last fix commit, with a labelled failure (D-56); independent re-run per wave; the full suite at each gate head (AC-11) | tool | `scripts/revert-proof.ts <ID> [--out <file>]` | 24-02 (tool and self-test), every fix plan (end-of-plan proofs); gates 24-08, 24-15, 24-20 | ⬜ pending |
| R3 | 14 candidates triaged before any fix | realpath | `triage/AUD-ANTIRUG-006/-019/-021`, `AUD-EXIT-006/-011/-018/-017/-020/-023`, `AUD-BUY-014`, `AUD-DB-015`, `AUD-TX-018/-020` | 24-03 | ⬜ pending |
| R8 | UFV-01..09 and the OD-14 replay at pinned blocks; fork failure text redacted | fork + unit | `test/fork/phase24/*.fork.test.ts` + rails files (operator run); `test/unit/redactForkUrl.test.ts` | 24-04 | ⬜ pending |
| R9 | Real-DB-copy migration for every new schema version | tool | `scripts/check-real-db-migration.ts --expect-version N` under the wrapper | 24-02 (tool, schema 7), each schema plan (24-06, 24-09, 24-10, 24-17, 24-19), 24-17 (D-37 count), 24-21 (final 7 → current) | ⬜ pending |
| R10 | Operator preflight on the real `.env` | manual + tool | operator one-liner under `verify-prod-untouched` | 24-14, 24-21 | ⬜ pending |
| R11 | Signing-site census at every gate | tool | `npm run check:census` | gates 24-08/24-15/24-20, 24-21; 24-11 | ⬜ pending |
| R12 | No probe file in OS temp after return, throw or kill (D-51) | realpath (railed child) | `triage/AUD-DB-025.test.ts` | 24-06 | ⬜ pending |
| R13 | A sentinel key/token is never logged or sent, in any encoding (D-50) | realpath | `test/realpath/secretRedaction.test.ts`, `triage/AUD-DB-009.test.ts`, `AUD-DB-010.test.ts` | 24-14 | ⬜ pending |
| D-54 | Preflight never writes the live database (no pragma, `user_version` or migration write); it reports a pending upgrade | realpath (railed child on a temp WAL DB, byte-compared) + integration | `triage/AUD-DB-026.test.ts`, `AUD-DB-006.test.ts`, `test/integration/dbUpgrade.test.ts` | 24-14 | ⬜ pending |
| AC-06 | Unnamed knownBug flip fails the gate | tool | `scripts/check-knownbug-flips.ts --head` after every fix commit | 24-02; every fix plan | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `.planning/audit/inputs/phase24-population.json` and `check.ts --stage phase24` with self-test cases (AC-01..AC-08)
- [ ] `scripts/revert-proof.ts` proving each finding at its own last fix commit (D-56), with a self-test on a throwaway repo (AC-09..AC-15, including non-consecutive fix commits refused and "no fix commit" exit 3), proven once on a real finding in 24-05 (worktree vs in-place, research Open Question 5)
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
| Deliberate-buy typed confirmation in a real terminal | D-24, D-26 | The operator's own terminal | Covered by automated tests through the launcher (24-13): a wrong phrase or end of input refuses; `BUY <amount> <chain> <token>` confirms; `OVERRIDE <guard>` applies to one buy only. Planner choice: the prompt reads stdin without requiring a TTY, so the real-path test can drive it; the exact phrase naming the token and amount makes an accidental confirmation impossible |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30 s for the per-task quick command
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
