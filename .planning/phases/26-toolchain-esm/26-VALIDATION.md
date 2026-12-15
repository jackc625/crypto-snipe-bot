---
phase: "26"
slug: "toolchain-esm"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-14"
---

# Phase 26 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `26-RESEARCH.md` § Validation Architecture. Process per CONTEXT D-02: failing test first where a bug is fixed, each change runs its own tests, the full gate once per wave. No per-commit or per-bump runs, no test matrices, no revert/redo proofs. One-time checks are run once and recorded in the plan SUMMARY; they get no permanent test, gate or script.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 4.1.2 at the phase start, then the pinned Vitest 5 release (projects: unit, integration, realpath, fork). Node 26.15.0 by absolute path |
| **Config file** | `vitest.config.ts` (SAFE-02 rails via `test/rails/setup.cjs`, ledger `globalSetup`) |
| **Quick run command** | `PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH" npx vitest run <file> --project <p>` |
| **Full suite command** | the three projects wrapped by `verify-prod-untouched`, inside `gate/wave-gate.sh` (W1 in 26-08, W2 in 26-12) |
| **Estimated runtime** | Suite: 10 to 13 minutes. `check.ts --stage phase24`: about 12 minutes or more. Quick run: seconds per file |

---

## Sampling Rate

- **After every task commit:** that change's own tests only (D-02)
- **At the two wave gates:** W1 (26-08, before `type: module`, AC-07) and W2 (26-12, right after the switch, AC-24): type checks, railed suite, recordings compared, mock gates, census and its floor history, commits, triage register, format, knip, cycles. W2 adds the import smoke and `check.ts --stage phase24`. A third run (W3) happens only if an operator-ruled finding fix lands (D-11)
- **Before `/gsd-verify-work`:** W2 green on Node 26.15.0, the end-of-phase line in 26-16, the operator's fork run, and the recorded Ctrl+C results
- **Max feedback latency:** one task's own tests
- **Known gap:** `npm test` is red from 26-09 to 26-11. Most type fixes land before it (26-05 to 26-07); `npm run typecheck` reaches zero in 26-11, and W2 closes the gap

---

## Per-Task Verification Map

| Req / AC | Behavior | Task | Test Type | Check | Status |
|----------|----------|------|-----------|-------|--------|
| R1 AC-01 | Vitest 5 pinned; four changed tests fixed | 26-01 T2 | unit | `vitest run --project unit test/unit/rails` and the two exitEngine files | ⬜ pending |
| R1 AC-02, AC-03 | Per-file counts, Vitest 4 against 5; missing and empty files fail | 26-01 T1, 26-08 T2 | one-time | throwaway script; result in `26-VITEST-COUNT-DIFF.json` | ⬜ pending |
| R1 AC-04 | Fork cases counted from the source, then matched by the fork run | 26-08 T2, 26-16 T2 | one-time + operator | `vitest list --project fork --static-parse --json` | ⬜ pending |
| R1 AC-05 | Rails in every worker; fork files sequential | 26-08 T1 | gate | W1 | ⬜ pending |
| R2 AC-08..13 | Lint scope, file counts, exit rule, baseline | 26-15 T2 | report | `npm run lint` | ⬜ pending |
| R2 NAC-05 | Config differs from the preset only as recorded | 26-15 T2 | one-time | `--print-config` comparison | ⬜ pending |
| R2 AC-14 (D-19) | Rulings in the Decision Index | 26-14 T1 | one-off | read the three index rows | ⬜ pending |
| R3 AC-16 | Every `.ts` file is in the root program | 26-12 T2 | one-time | `--listFilesOnly` against `git ls-files` | ⬜ pending |
| R3, R4 AC-17, AC-20, AC-22 | Root and dashboard clean on TS 7, root clean on TS 6 | 26-05, 26-06, 26-11 T1 | gate | `npm run typecheck` | ⬜ pending |
| R4 AC-24 | Phase 24 proofs unchanged | 26-12 T1 | gate | `check.ts --stage phase24` in W2 | ⬜ pending |
| R5 AC-25, AC-26 | Entry and scripts on plain node | 26-09 T1, T2 | real Node | `node src/main.ts` refusal under VITEST in an empty folder | ⬜ pending |
| R5 AC-27 | Plain-node children; load flags refused | 26-04, 26-10 T1 | unit | `test/unit/rails` | ⬜ pending |
| R5 AC-28 | Node check, then env loader; nothing stateful before the lock | 26-03 T2, 26-10 T1 | unit, real-Node child | `test/unit/mainEntry.test.ts` | ⬜ pending |
| R5 AC-30, D-14 | contracts/ compiles; the deploy script loads, no deploy | 26-03 T3, 26-12 T2 | one-time | contracts type check; railed children | ⬜ pending |
| R6 AC-31..35 | Every entry imports inertly; blocks CI | 26-02, 26-11 T3, 26-15 T1 | smoke | `npm run check:smoke` | ⬜ pending |
| R7 AC-36, AC-37 | Singletons once; duplicates refused, casing alias included | 26-10 T1 | unit | `test/unit/guards/singleton.test.ts` | ⬜ pending |
| R7 AC-38 | `src/bot.ts` refuses a direct start | 26-12 T2 | one-time + integration | railed child; `directEntryGuard.test.ts` | ⬜ pending |
| R7 AC-39 | 0 cycles | 26-12 T1 | gate | `npm run check:cycles` | ⬜ pending |
| R8 AC-40..42 | Both ethers copies faked; Flashbots recordings equal | 26-10 T2 | realpath | `harness.test.ts`, `flashbots-v2`, `flashbots-v3` | ⬜ pending |
| R8 AC-43 | `instanceof` list | 26-12 T2 | one-time | throwaway type-aware script | ⬜ pending |
| R9 AC-45 | Entry loads only the shutdown module | 26-13 T1 | smoke | `npm run check:smoke` | ⬜ pending |
| R9 AC-47 | State machine unchanged | 26-03 T1 | unit | diff of the moved lines; `twoStageSigint.test.ts` | ⬜ pending |
| R10 AC-48, AC-51 | Documents name the proven commands | 26-09 T3, 26-13 T3 | one-time | `git grep` | ⬜ pending |
| R10 AC-49 | Only listed ts-node references | 26-16 T1 | one-time | `git grep -n ts-node` | ⬜ pending |
| R11 AC-52 | Every action pinned | 26-15 T1 | gate | `npm run check:pins` | ⬜ pending |
| R12 AC-56..60 | Recordings, census, gates and commits hold | 26-08, 26-12, 26-16 T1 | gate | W1, W2, `npm run check:commits` | ⬜ pending |
| R13 AC-61 | Bot floor below, at and above 26.15.0; runs before the lock | 26-03 T2, 26-12 T2 | unit + one-time | `botNodeFloor.test.ts`; Node 24.18.0 run | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Vitest 4 counts captured before the bump, from the repo itself (26-01 T1)
- [ ] Every command script guarded, `scripts/recover-sell-ladys.ts` first, before any import smoke exists (26-02 T1)
- [ ] The Phase 26 copy of the gate script (26-08 T1)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| One Ctrl+C starts only stage 1, and the prompt returns after the process has exited, in Git Bash and PowerShell | TOOL-06 (AC-46, D-06..D-08) | A real console signal can't be produced from a test | Operator runs the Ctrl+C entry with one one-line command per shell, then the leftover-process check; results are recorded |
| Post-ESM fork run executes exactly the static count, Flashbots-path tests included | TOOL-01, TOOL-05 (AC-04, AC-44) | Needs `ETH_FORK_RPC_URL`, which only the operator's shell has | `npm run test:fork`; compare executed and skipped cases with the static count |
| `detect-contract-changes` reports `contracts=true` with the read-only token | CI-04 (AC-53) | CI runs only on a PR or push to `main` | Read the job output on this phase's PR, which touches `contracts/` (D-14) |
| Linux `npm ci`, suites, smoke and type checks | TOOL-01, TOOL-03, CI-04 | No Linux machine here | Deferred follow-up for the ship step: this phase's PR |

---

## Validation Sign-Off

- [x] Every task has an `<automated>` check, except the four operator checkpoints
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] No MISSING references
- [x] No watch-mode flags
- [x] Feedback latency: one task's own tests
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending

## Validation Audit 2026-12-15

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |
