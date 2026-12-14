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
> Source: `26-RESEARCH.md` § Validation Architecture. Process per CONTEXT D-02: failing test first where a bug is fixed, each change runs its own tests, the full gate once per wave. No per-commit or per-bump runs, no test matrices, no revert/redo proofs.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 4.1.2 at the phase start, then the pinned Vitest 5 release (projects: unit, integration, realpath, fork). Node 26.15.0 by absolute path |
| **Config file** | `vitest.config.ts` (SAFE-02 rails via `test/rails/setup.cjs`, ledger `globalSetup`) |
| **Quick run command** | `PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH" npx vitest run <file> --project <p>` |
| **Full suite command** | `npm test` (unit + integration + realpath) inside the Phase 26 wave gate |
| **Estimated runtime** | Suite: 10 to 13 minutes. `check.ts --stage phase24`: about 12 minutes or more. Quick run: seconds per file |

---

## Sampling Rate

- **After every task commit:** that change's own tests only (D-02)
- **After every plan wave:** one full gate: the type checks that exist at that point, the railed suite, recordings compared, the mock gates, census and its floor history, `check:commits`, `check.ts` triage and phase24, format, knip, cycles, and the import smoke once it exists
- **Before `/gsd-verify-work`:** full gate green on Node 26.15.0, the operator's fork run, and the recorded Ctrl+C results
- **Max feedback latency:** one task's own tests
- **Known gap:** between the ES module switch and the type fixes reaching zero, no root type check is green. The plans keep those two steps adjacent

---

## Per-Task Verification Map

Requirement-level map from research; the planner binds each row to task IDs.

| Req / AC | Behavior | Test Type | Automated Command | File Exists | Status |
|----------|----------|-----------|-------------------|-------------|--------|
| R1 AC-02, AC-03 | Per-file counts equal between Vitest 4 and 5; missing, zero-test and "no test suite found" files fail | gate | count-diff script over the two JSON reports | ❌ W0 | ⬜ pending |
| R1 AC-04 | Fork cases counted without running them | gate | `npx vitest list --project fork --static-parse --json` plus expansion of `each` and loops | ❌ W0 | ⬜ pending |
| R1 AC-05 | Rails install in every worker; fork files stay sequential | unit | `npx vitest run --project unit test/unit/rails` | ✅ | ⬜ pending |
| R2 AC-08, AC-09, AC-13 | Lint scope, non-zero file counts, exit-code rule | gate | `npm run lint` | ❌ | ⬜ pending |
| R2 NAC-05 | Effective config differs from the preset only as recorded | unit | a `--print-config` comparison test | ❌ | ⬜ pending |
| R3 AC-16 | Every `.ts` file is in the root program | unit | `--listFilesOnly` compared with `git ls-files` | ❌ | ⬜ pending |
| R3, R4 AC-17, AC-20, AC-22 | Root and dashboard clean on TS 7, root clean on TS 6 | gate | `npm run typecheck` (compiler called by path, asserts major 7) | ❌ | ⬜ pending |
| R4 AC-24 | Phase 24 proofs unchanged | gate | `check.ts --stage phase24` (slow; run in the background) | ✅ | ⬜ pending |
| R5 AC-27 | Children are plain `node`; `-r`, `--import`, `--loader` refused | unit | `test/unit/rails/childRails.test.ts` | ✅ needs edits | ⬜ pending |
| R5 AC-28 | Node check, then env loader; no stateful module before the lock | integration | railed real-Node child with `module.registerHooks` | ❌ | ⬜ pending |
| R5 AC-30, D-14 | The contracts deploy script loads under the ES module root | one-off + gate | `npx ts-node` load of the script in `contracts/` with no chain argument: usage line and exit 1, no deploy | ❌ | ⬜ pending |
| R6 AC-31..35 | Every entry imports inertly | smoke | the real-Node import smoke script | ❌ | ⬜ pending |
| R7 AC-36, AC-37 | Singletons once; duplicates refused, casing alias included | unit | `test/unit/guards/singleton.test.ts` plus a registry count on the booted graph | ✅ needs edits / ❌ | ⬜ pending |
| R7 AC-38 | `node src/bot.ts` refuses | integration | `test/integration/directEntryGuard.test.ts` | ✅ | ⬜ pending |
| R7 AC-39 | 0 cycles | static | `npm run check:cycles` | ✅ | ⬜ pending |
| R8 AC-40..42 | Both ethers copies faked; Flashbots recordings equal | realpath | `npx vitest run --project realpath test/realpath/harness.test.ts test/realpath/scenarios` | ✅ needs edits | ⬜ pending |
| R8 AC-43 | `instanceof` census | one-off | a type-aware script over `src/` | ❌ | ⬜ pending |
| R9 AC-47 | State machine unchanged | unit | `test/unit/bot/twoStageSigint.test.ts` | ✅ | ⬜ pending |
| R10 AC-49 | Only allow-listed ts-node references | unit | a `git grep` test with the allow-list | ❌ | ⬜ pending |
| R11 AC-52 | Every action pinned | gate | the in-repo pin check | ❌ | ⬜ pending |
| R12 AC-56..60 | No toolchain commit changes behavior; recordings, census and gates hold | gate | the wave gate | ❌ W0 (Phase 26 copy) | ⬜ pending |
| R13 AC-61 | Bot floor below, at and above 26.15.0; runs before the lock | unit + probe | a test of the pure check, plus a real-Node probe with Node 24 | ❌ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Vitest 4 JSON report at the phase-start commit, captured before the bump (not from a copy under `%TEMP%`, where three database-path tests fail)
- [ ] Count-diff script with a failing fixture for a missing file, zero tests and "no test suite found" (AC-03)
- [ ] A Phase 26 wave gate script: the Phase 25 one calls ts-node and `tsconfig.bot.json` and defaults to Node 22.16
- [ ] Every command script guarded so importing it does nothing, `scripts/recover-sell-ladys.ts` first (importing it today sells on mainnet), before any import smoke exists

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| One Ctrl+C starts only stage 1, and the prompt returns after the process has exited, in Git Bash and PowerShell | TOOL-06 (AC-46, D-06..D-08) | A real console signal can't be produced from a test | Operator runs the Ctrl+C entry with one one-line command per shell, then the leftover-process check; results are recorded |
| Post-ESM fork run executes exactly the static count, Flashbots-path tests included | TOOL-01, TOOL-05 (AC-04, AC-44) | Needs `ETH_FORK_RPC_URL`, which only the operator's shell has | `npm run test:fork`; compare executed and skipped cases with the static count |
| `detect-contract-changes` reports `contracts=true` with the read-only token | CI-04 (AC-53) | CI runs only on a PR or push to `main` | Read the job output on this phase's PR, which touches `contracts/` (D-14) |
| Linux `npm ci`, suites, smoke and type checks | TOOL-01, TOOL-03, CI-04 | No Linux machine here | This phase's PR |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency: one task's own tests
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
