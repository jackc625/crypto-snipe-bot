---
phase: "27"
slug: "domain-restructure-runtime-seams"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-15"
---

# Phase 27 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `27-RESEARCH.md` § Validation Architecture. The process follows CONTEXT D-02:
> - Each change runs its own tests, and the full gate runs once per wave, using the workflow's one agent.
> - There are no per-commit full runs, test matrices, revert or redo proofs, or mutation checks.
> - One-time measurements (AC-16 branch coverage, AC-45 failing fixtures) run once, and their results go in the plan SUMMARY.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2. Projects: unit, integration, realpath, fork. Node 26.15.0 by absolute path; never `nvm use` |
| **Config file** | `vitest.config.ts`. Each project's `setupFiles` runs `test/rails/setup.cjs` first. The realpath project then runs `test/realpath/harness/setup.ts`, and the new shared init setup comes last (D-09; for realpath, `world.ts` `loadGraph` owns init) |
| **Quick run command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; node node_modules/vitest/vitest.mjs run --project <unit\|integration\|realpath> <files>` |
| **Full suite command** | `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; npm run test:unit && npm run test:integration && npm run test:realpath && npm run check:recordings-compared && npm run check:commits && npm run check:smoke && npm run check:census` (the wave gate, run once per wave by one agent) |
| **Estimated runtime** | Full suite: about 10–13 minutes (Phase 26 measurement). Quick run: seconds per file |

---

## Sampling Rate

- **After every task commit:**
  - the move/split check (`scripts/check-restructure-commit.ts`, once it exists), `npm run typecheck` and `npm run check:vi-mock`
  - the changed code's own tests
  - when a gate script names a moved module, the gate that names it: `check:census`, `check:realpath-mocks` or `check:smoke` (RESEARCH Pitfall 5)
- **After every plan wave:** the full suite command above, with the recordings compared (one agent).
- **Before `/gsd-verify-work`:**
  - the full gate is green, and the size and dependency-cruiser checks are blocking in CI
  - the D-13 findings batch has been ruled, and the gate has re-run after any fix
  - the operator fork run passes (AC-50)
- **Max feedback latency:** one task's own tests.

---

## Per-Task Verification Map

The planner fills this table task by task. Requirement-level map, from RESEARCH:

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| STRUCT-01 | 13 domains only, no `utils/` (AC-1/2) | unit (AST/dir walk) | `… --project unit test/unit/domainLayout.test.ts` | ❌ W0 | ⬜ pending |
| STRUCT-02 | ≤400 code lines per file (AC-11/12) | gate script + self-test | `node scripts/check-sizes.ts --files` | ❌ W0 | ⬜ pending |
| STRUCT-03 | pure move / split, D-04 await count (AC-5–8) | gate script per commit | `node scripts/check-restructure-commit.ts --rev HEAD` | ❌ W0 | ⬜ pending |
| STRUCT-03 | mock specifiers resolve (AC-4) | gate | `npm run check:vi-mock` | ✅ | ⬜ pending |
| STRUCT-04 | no import side effects (AC-21; D-15, D-21 exceptions) | integration (railed child per module) | `… --project integration test/integration/importSideEffects.test.ts` | ❌ W0 | ⬜ pending |
| STRUCT-04 | named errors before init and on a second init (AC-23/24; incl. `initLogger`) | unit | `… --project unit test/unit/initGuards.test.ts` | ❌ W0 | ⬜ pending |
| STRUCT-04 | NAC-6 lock first, `app/main.ts` entry (D-20) | unit (child) | `… --project unit test/unit/mainEntry.test.ts` | ✅ (tests 4–6 rewritten) | ⬜ pending |
| STRUCT-05 | dependency-cruiser rules + zero-module refusal (AC-44/45; D-19, D-23) | gate script | `node scripts/check-deps.ts` | ❌ W0 | ⬜ pending |
| STRUCT-06 | ≤120 code lines per function (AC-13) | gate script | `node scripts/check-sizes.ts --functions` | ❌ W0 | ⬜ pending |
| STRUCT-06 | AC-16 branch coverage per money-path function | one-time measurement | `… --project realpath --coverage --coverage.include=<file> <tests>` | ✅ tool | ⬜ pending |
| QUAL-04 | env ban (AC-26), schema sync (AC-27), alias (AC-28), blanks (AC-29) | unit | `… --project unit test/unit/envBan.test.ts test/unit/envExampleSpecs.test.ts test/unit/envExampleReadSync.test.ts` | partial | ⬜ pending |
| QUAL-04 | env recordings equal (AC-32) | realpath | `… --project realpath test/realpath/env/envMatrix.test.ts` | ✅ (harness change first, Pitfall 9) | ⬜ pending |
| QUAL-05 | timer ban + async-interval ban, incl. `() => void fn()` (AC-40/36; D-18) | unit (AST) | `… --project unit test/unit/timerBan.test.ts` | ❌ W0 | ⬜ pending |
| QUAL-05 | skip / finally / drop for the four loops (AC-33–35; D-18), NAC-9 hung RPC | unit (fake timers) | `… --project unit test/unit/app/periodicChecks.test.ts` | ❌ W0 | ⬜ pending |
| QUAL-05 | zero live timers after shutdown, registry live count, backstop excluded by name (AC-41/42; D-17) | integration (child) | `… --project integration test/integration/shutdownTimers.test.ts` | ❌ W0 | ⬜ pending |
| AC-47–49 | invariant tests unchanged; census ≥17 | existing | `npm run check:census` + the ordering and identity tests | ✅ | ⬜ pending |

`…` = `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"; node node_modules/vitest/vitest.mjs run`

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `scripts/move-module.ts` (codemod, handles `?query` specifiers) and `scripts/check-restructure-commit.ts` (pure move + split + await count), each with a self-test fixture set
- [ ] `scripts/check-sizes.ts` with fixtures: 400/401, 120/121, a blank line inside a template, a trailing comment, JSDoc, an IIFE, nesting
- [ ] `scripts/check-deps.ts` wrapper (refuses a zero-module run) and the AC-45 fixture folder
- [ ] D-12 AST ban tests (env, timers, async intervals), each with a non-empty-scan guard, finding the registry and config by exported symbol or directory, never by a named `src/` file (AC-37)
- [ ] The shared init setup file, the init call in realpath `world.ts`, and the D-14 one-line inits in the 37 `resetModules` files (own test-harness commit)
- [ ] CI steps in `.github/workflows/test.yml` for the size and dependency-cruiser checks (blocking; the function-size step blocks only from the end of the decomposition wave)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| D-10 matrix and placement approval (AC-43) | STRUCT-01, STRUCT-05 | operator ruling | Operator reviews the full placement table, matrix differences M1–M8, the signer set (D-23) and the named import-time exceptions (D-15, D-21) before the first move |
| AC-15 money-path list and OD-12 sign-off | STRUCT-06 | operator ruling | Operator approves the money-path list with lock attribution and unreachable branches before any money-path break-up |
| D-13 findings batch | — | operator ruling | After the final wave gate, operator rules each finding card: fix now (`behavior(27-findings)`) or assign to a later phase |
| Operator fork run on the final layout (AC-50) | all | needs the operator's fork environment | Operator runs the fork suite on the final code commit and records the result |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency: one task's own tests
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
