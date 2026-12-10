---
phase: "25"
slug: "behavior-neutral-cleanup-dependencies"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-08"
---

# Phase 25 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `25-RESEARCH.md` § Validation Architecture. Process per CONTEXT D-02 (Phase 24 D-120): failing test first where a bug is fixed, each change runs its own tests, the full gate once per wave. No added per-commit or per-bump runs, no test matrices, no revert/redo proofs.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 4.1.x (projects: unit, integration, realpath, fork); Node 22.16.0 by absolute path until the Node 26 switch (25-24), then Node 26.15.0 by absolute path (operator chose the 26.15.0 security release over the planned 26.14.0) |
| **Config file** | `vitest.config.ts` (SAFE-02 rails via `test/rails/setup.cjs`, ledger `globalSetup`) |
| **Quick run command** | `PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" npx vitest run <file> --project <p>` |
| **Full suite command** | `npm test` (unit + integration + realpath), then `npm run check:recordings-compared`, `npm run check:commits`, `npm run check:census`, `npm run check:vi-mock`; once they exist also `npm run knip`, `npm run check:cycles`, `npm run format:check` |
| **Estimated runtime** | Full gate: tens of minutes (realpath suite dominates); quick run: seconds per file |

---

## Sampling Rate

- **After every task commit:** that change's own tests only (D-02)
- **After every plan wave:** the full gate (SPEC Constraints: full railed suite, `check:commits`, `check:recordings-compared` on a full realpath run, `check:census`)
- **Before `/gsd-verify-work`:** full gate green on Node 26.15.0
- **Max feedback latency:** one task's own tests

---

## Per-Task Verification Map

Requirement-level map from research; the planner binds each row to task IDs.

| Req / AC | Behavior | Test Type | Automated Command | File Exists | Status |
|----------|----------|-----------|-------------------|-------------|--------|
| R1 AC-01..04 | gitattributes rules; renormalize is a no-op on re-run; Ignition hashes match SAFE-01 manifest | static + one-off | `git diff --ignore-cr-at-eol <c>~1 <c>`; sha256 vs manifest; `git add --renormalize . && git status --porcelain` | one-off | ✅ green |
| R2 AC-05..08 | one `fmt:` commit; check passes | static | `npm run format:check` | ✅ | ✅ green |
| R3 AC-09..11 | dead code gone; knip 0 | static | `npm run knip`; `npm run check:vi-mock` | ✅ | ✅ green |
| R4 AC-12 | 0 cycles | static | `npm run check:cycles` | ✅ | ✅ green |
| R5 AC-13 | loader is first import; no other dotenv site | unit (source scan) | new source test over `src/` + `scripts/` | ✅ | ✅ green |
| R5 AC-14 | second load does nothing | unit | new loader test | ✅ | ✅ green |
| R5 AC-15/66 | real `.env` never loaded under tests | rails | `test/unit/rails/dotenvSrcSkip.test.ts` (updated), `test/rails/probes/dotenvProbe.ts` | ✅ (update) | ✅ green |
| R5 D-03 | `LOG_LEVEL` stays ignored where ignored today | realpath | `test/realpath/triage/AUD-DB-005.test.ts` (fixture updated) | ✅ (update) | ✅ green |
| R5 recordings | env matrix recordings unchanged | realpath | `test/realpath/env/envMatrix.test.ts` + `check:recordings-compared` | ✅ (harness update) | ✅ green |
| R6 AC-16..19 | alert text follows verdict (V2 + V3; safe/unsafe/unknown) | unit | new alert-builder test, failing first; `AUD-BUY-009.test.ts` flips | ✅ | ✅ green |
| R7 AC-20..23 | junk untracked; protected hashes unchanged | one-off | `git ls-files`; sha256 before/after (operator one-liner for `data/`) | — | ✅ green |
| R8 AC-24/25 | `.env.example` ↔ code reads, both directions | unit | new sync test | ✅ | ✅ green |
| R9 AC-26 | staged blob checked, from any cwd | unit (railed child) | new test + fixture child, failing first | ✅ | ✅ green |
| R10 AC-27..31 | minimal child env; fail-closed; shared tripwire | unit + fork | `test/unit/rails/hardhatChildEnv.test.ts` (flip), fork tests, `npm run test:fork` (operator, needs `ETH_FORK_RPC_URL`) | ✅ (update) | ✅ green |
| R11 AC-32..37 | package installs; no root hardhat; record hashes; bytecode identical | one-off + fork | `npm ci` in `contracts/`; `npm ls hardhat`; bytecode JSON diff; `npm run test:fork` | — | ✅ green |
| R12 AC-38/39 | manifest fields | unit | small manifest test | ✅ | ✅ green |
| R13 AC-40..42 | Node 26 everywhere; db-upgrade floor | unit | node-floor helper test + db-upgrade accepts-26 / refuses-older test | ✅ | ✅ green |
| R14 AC-43..46 | audit 0; latest; one ethers | static | `npm audit --omit=dev`; `npm ls ethers`; `npm outdated --omit=dev` | — | ✅ green |
| R15 AC-47 | `npm ci` without legacy peers | static | `npm ci` (Windows); CI at push | — | ✅ green |
| R16 AC-48/49 | better-sqlite3 13 on prod-DB copy | one-off | agent read script on the operator-made copy; operator hash one-liner | — | ✅ green |
| R17 AC-50..54 | behavior-neutral proof | gate tools | `check:commits`, `check:recordings-compared`, `check:census`, `.planning/audit/tools/check.ts` | ✅ | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

### Plan / task binding (planner, 2026-12-08)

| Req / AC | Plan · Task | Test or check |
|----------|-------------|---------------|
| R1 AC-01..04 | 25-01 T1 | gitattributes lines, CRLF count 0, `--ignore-cr-at-eol` diff, manifest hashes, renormalize idempotent |
| R2 AC-05..08 | 25-12 T1-T3; gates 25-13/21/26 | `npm run format:check`; fmt commit path check; `.git-blame-ignore-revs` |
| R3 AC-09..11 | 25-14 T1-T3; 25-20 T1-T2 | `npm run knip`, `npm run check:vi-mock`, AC-11 searches |
| R4 AC-12 | 25-17 T1-T2; 25-18 T1-T2 | `npm run check:cycles` |
| R5 AC-13 | 25-16 T2 | `test/unit/env/entryEnvFirst.test.ts` |
| R5 AC-14 | 25-15 T1 | `test/unit/env/loadEnv.test.ts` |
| R5 AC-15/66 | 25-15 T2; 25-16 T2 | `test/unit/rails/dotenvSrcSkip.test.ts` |
| R5 D-03 | 25-15 T2 | `test/realpath/triage/AUD-DB-005.test.ts` |
| R5 recordings | 25-15 T1 | `test/realpath/env/envMatrix.test.ts` + gate `check:recordings-compared` |
| R6 AC-16..19 | 25-19 T1-T3; 25-21 T1 | `test/unit/newTokenAlert.test.ts`, `test/realpath/triage/AUD-BUY-009.test.ts` and the `test/realpath/harnessCapture.test.ts` alert pin (RED first), `check:commits` |
| R7 AC-20..23 | 25-03 T1-T3 | `git ls-files`; operator before/after hashes (SWEEP-UNTOUCHED) |
| R8 AC-24/25 | 25-11 T1-T2 | `test/unit/envExampleReadSync.test.ts` |
| R9 AC-26 | 25-04 T1-T2 | `test/unit/checkEmptyFiles.test.ts` (RED first) |
| R10 AC-27..31 | 25-05; 25-06; 25-08 T1; 25-26 T2 | `hardhatChildEnv.test.ts`, `hardhatConfigIsolation.test.ts`, `forkHarnessGuards.test.ts` (RED first); operator `npm run test:fork` |
| R11 AC-32..37 | 25-09 T1-T2; 25-10 T1-T3; 25-26 T2 | bytecode table cmp, manifest hashes, `npm ci` in contracts/, `npm ls hardhat`; operator fork run |
| R12 AC-38/39 | 25-20 T2; 25-24 T3 | `test/unit/manifest.test.ts` |
| R13 AC-40..42 | 25-24 T1-T3; 25-25 T2; 25-26 | `test/unit/nodeFloor.test.ts`, `test/integration/dbUpgradeNodeFloor.test.ts`; W4 gate on Node 26; CI at push |
| R14 AC-43..46 | 25-23 T1-T2; 25-25 T1; 25-26 T1 | `npm audit --omit=dev`, `npm ls ethers` (one copy, at the pinned version), `npm outdated --omit=dev` (OD-2 the only exception; versions re-resolved with `npm view` at run time); helmet 9 header capture before/after |
| R15 AC-47 | 25-25 T1; 25-26 T1 | `npm ci` on Windows; CI at push |
| R16 AC-48/49 | 25-22 T1-T3 | R9 tool and probe on the copy (12 vs 13); operator live-file fingerprints |
| R17 AC-50..54 | 25-01 T2; 25-08, 25-13, 25-21, 25-26 | gate script `gate/wave-gate.sh` (check:commits, check:recordings-compared, check:census, check.ts); `revert-proof.ts --self-test` merge cases and `check.ts --stage phase24 --through-wave D` (merge-aware AC-14 chain, 25-01 T2) |

---

## Wave 0 Requirements

- [x] `knip.json`, `.dependency-cruiser.cjs`, `.prettierrc.json`, `.prettierignore` + npm scripts `knip`, `check:cycles`, `format`, `format:check`
- [x] Env-loader unit test (AC-14) and first-import source test (AC-13)
- [x] Alert-builder test (AC-17), written failing first (CLEAN-05)
- [x] `.env.example` sync test (AC-25)
- [x] `check-empty-files.sh` railed-child test (AC-26), failing first
- [x] Fork harness: zero-executed check, shared tripwire usage, child-env test flip (AC-27..29), failing first where they are fixes
- [x] Node-floor helper test + db-upgrade floor test (AC-41)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Fresh prod-DB copy | R16 (D-08) | Agents never read `data/` | Operator runs `npm run backup:state` with the bot off, from a one-line command the executor gives |
| Live DB sha256 + mtime unchanged | R16 AC-49 | Reads `data/` | Operator one-liner given by the executor |
| `data/` hash before/after the sweep | R7 AC-23 | Reads `data/` | Operator one-liner given by the executor |
| Node 26 install | R13 (D-10) | Machine-level install | Operator runs `nvm install 26.14.0` (never `nvm use`) from a one-line command |
| Fork suite run | R10 AC-28/29, R11 AC-37 | Needs `ETH_FORK_RPC_URL` (archive RPC, operator shell only) | Operator runs `npm run test:fork` from a one-line command |
| Linux CI `npm ci` and suite on Node 26 | R13 AC-40, R15 AC-47 | Observable only at push | Checked on the phase's push |

**Manual-only results (2026-12-10):** fresh prod-DB copy and live-file fingerprints done by the operator (25-22, backups 2026-12-09, VERIFY OK); `data/` hashes before/after the sweep done (25-03, SWEEP-UNTOUCHED); Node 26.15.0 installed by the operator (25-24, D-10); fork suite run 4 passed: 19 files, 65 passed, 1 labelled skip (AUD-TESTI-021, Phase 28), 54 node-talking tests, verdict untouched (25-OPERATOR-RUNS.json); **Linux CI on Node 26: still pending, visible only after the push.**

---

## Audit Evidence (validate-phase, 2026-12-10, HEAD 8ec3e9d3)

- Every test file the binding table names exists and passed in the post-merge railed suite (run vpu-20261210T061814-18500-6dd56e: 475 files, 2656 passed, 0 failed, 0 skipped, verdict untouched, ledger ok, nonLoopbackAllowed 0) on Node 26.15.0: entryEnvFirst 6, loadEnv 5, dotenvSrcSkip 13, AUD-DB-005 1, envMatrix 137, newTokenAlert 34, AUD-BUY-009 2, harnessCapture 25, envExampleReadSync 8, checkEmptyFiles 1, hardhatChildEnv 7, hardhatConfigIsolation 3 (test/unit/), forkHarnessGuards 14 (test/unit/), manifest 5, nodeFloor 5, dbUpgradeNodeFloor 2.
- Static checks on 2026-12-10 (25-26 continuation, Node 26.15.0): format:check, knip, check:cycles, check:vi-mock, check:census (17 / floor 17), check:commits all exit 0; three tsc configs plus tsconfig.fork24.json exit 0; build (`tsc`) exit 0.
- Gate tools: W4 gate GATE_FAIL=0 (recordings compared 158/158); `check.ts --stage triage`, `--stage phase24 --through-wave D` and `--stage partial` PASS fail 0 (after AUD-ANTIRUG-045/046 were registered).
- One-off and static records in the plan summaries: renormalize and Ignition hashes (25-01, IGNITION OK 10; 25-26 Task 3 AC-57), `npm audit --omit=dev` 0 and one ethers (25-23, 25-25, 25-26), `npm ci` on Windows in root, contracts/ and dashboard/ (25-25), better-sqlite3 13 on the prod-DB copy (25-22).
- Gaps found: 0. No tests generated.

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < one task's own tests
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** validated 2026-12-10 (validate-phase at the Phase 25 close; HEAD 8ec3e9d3)

## Validation Audit 2026-12-10

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |
