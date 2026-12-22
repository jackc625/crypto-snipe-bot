---
phase: "28"
slug: "lint-zero-real-path-test-quality"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-21"
---

# Phase 28 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: 28-RESEARCH.md § Validation Architecture, and the SPEC's test-run economy (Constraints).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2 (projects `unit`, `integration`, `realpath`, `fork`), coverage-v8 5.1.2; fast-check 5.0.1 inside it |
| **Config file** | `vitest.config.ts`; Stryker's own config only in its throwaway clone (D-14) |
| **Quick run command** | `PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH" node node_modules/vitest/vitest.mjs run --project <p> <file>` |
| **Full suite command** | `PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH" npm run test` then `npm run check:recordings-compared -- --run-id <id>` |
| **Estimated runtime** | ~700 seconds for the full suite (CI run 50882475728: unit 109 s, integration 40 s, real-path 551 s); about 1.5× with coverage on |

---

## Sampling Rate

- **After every task commit:** the changed code's own test files, `npm run typecheck`, and ESLint on the changed files.
- **After every plan wave:** one full run (`npm run test`), recordings compared, `check:commits`, `check:census`, `check:smoke`.
- **Before `/gsd-verify-work`:** full suite green, and the operator fork run on the final code (AC-43).
- **Max feedback latency:** about 120 seconds for per-commit checks (a single real-path file plus typecheck).
- A one-time demonstration (a rule, a gate or a property shown failing) is a command whose output goes in the plan SUMMARY, not a permanent test (D-02).
- **W1 (28-13, 2026-12-22):** passed under the operator ruling of 2026-12-21 (`gate/W1-ALLOWED-FAILURES.txt`) at gate head `eacca1b3` (record `gate/W1-GATE-RESULT.json`, `gate_fail_after_ruling` 0). Suite 530 files, 3353 tests: 3239 passed, 114 failed, 0 skipped; all 114 failures are in 25 of the 39 allowed files. Recordings compared equal; census 17 transaction-signing sites (floor 17); every other step exit 0. Run 1 at `181d9b0c` failed six checks outside the ruling, fixed in `4c63907f`..`eacca1b3`.
- **W2 (28-34, 2026-12-22):** passed on the first run at gate head `f6a4c45f` (record `gate/W2-GATE-RESULT.json`, `gate_fail` 0; the W1 allowance no longer applies). Suite 533 files, 3112 tests: 3112 passed, 0 failed, 0 skipped. Recordings compared: 152 of 152 tracked recordings match, 0 differ. Census 17 transaction-signing sites (floor 17). Fake-ban gate: 0 violations, 48 cast-only PENDING files, 0 stale. Every other step exit 0 (type-coverage and coverage floors not yet run, exit null by design).
- **W3 (28-45, 2026-12-22):** passed on the second run at gate head `61f46eb1` (record `gate/W3-GATE-RESULT.json`, `gate_fail` 0). Suite 536 files, 3112 tests: 3112 passed, 0 failed, 0 skipped. Recordings compared: 152 of 152 tracked recordings match, 0 differ. Census 17 transaction-signing sites (floor 17), 0 problems. Fake-ban gate: 0 violations, 0 PENDING files. Lint and type coverage ran as blocking steps, both exit 0; every other step exit 0 (coverage floors exit null, W4 only). Run 1 at `898f7014` failed two tests and the census step, fixed in `7b55db32`, `b88021bd` and `61f46eb1`.

---

## Per-Task Verification Map

Filled by the planner per task and confirmed by `/gsd-validate-phase`. Requirement-level checks from research:

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| QUAL-01 | lint zero per folder; a folder with 0 files fails | gate | `npm run lint` (blocking mode) | ✅ blocking since 28-43 (`d3952ba4`, CI `e3f3ddff`) | ✅ green at W3: `lint-report: PASS 0 errors, 0 warnings over 1056 files in the four folders` (src 257, test 709, scripts 37, dashboard/src 53); 28-43 showed the refusal of a violation (exit 1) and of a folder with nothing to lint (exit 2) |
| QUAL-02 | no floating or misused promise | lint | part of `npm run lint` | ✅ | ✅ green for src/ and the dashboard at W1 (28-09 `31e8a8dd`..`b07bcdc5`, 28-10, 28-11; offBlockListener moved to the registry `6f37e30f`); test sites with their rewrite or lint plans |
| QUAL-03 | bad contract result = failed read; buy refused, sell goes on | real-path | `test/realpath/contractResult.test.ts` (uses `sc.node.setRead`) | ✅ 28-08 | ✅ green: `aa6cea4f` (test, failing) then `2edc37ed` (behavior, OD-20); 4/4 passed at W1 |
| QUAL-03 | raw-check limits (0, max, over-range, bool, address, trailing bytes, empty) | unit | `test/unit/infra/contractRead.test.ts` | ✅ 28-08 | ✅ green: `565a3820` (test, failing) then `ec86f2ad`; 17/17 passed at W1 |
| QUAL-06 | ≥ 99% per folder, unrounded; empty folder fails | gate | `node scripts/check-type-coverage.ts` | ✅ 28-44 (`f7219bdc`, CI `3cd6a196`) | ✅ green at W3 (--strict, measured / stored floor): src 99.3646 / 99.3, test 99.5297 / 99.5, scripts 99.5489 / 99.5, dashboard/src 99.6682 / 99.6; the empty-folder failure is shown in 28-44-SUMMARY.md |
| QUAL-07 | flag on, typecheck clean | gate | `npm run typecheck` | ✅ | ✅ green at W3: `noUncheckedIndexedAccess` on in the dashboard (`2f5cb8f9`, 28-12) and in the root project (`0393345f`, 28-42); typecheck exit 0 |
| TOOL-08 | refused and allowed commits | one-time demo | lefthook in a scratch clone; output in SUMMARY | ✅ `lefthook.yml` (`773af92c`, lint job `ac5a2df8`) | ✅ green: 28-04-SUMMARY.md D1 to D5 (unformatted and empty staged files refused, half-staged file kept, docs-only commit passes, refusal from PowerShell) and 28-43-SUMMARY.md (a staged lint violation refused, docs-only commit passes) |
| TEST-06 | no fakes in any suite; resolved paths; casts (D-10) | gate | extended `check:realpath-mocks` or new `check:fakes` | ✅ 28-14 | 🟡 fakes gone at W2: the gate's `check-realpath-mocks` step exit 0 with 0 violations and 0 stale entries; no PENDING reason starts with "fake: "; every row of 28-FAKES-LIST.md's 83 files has its outcome. 48 cast-only PENDING files (98 casts) remain, owned by 28-37..28-41 (W3) |
| TEST-07 | case counts reconcile per suite | one-time | case-count command at phase start and end; SUMMARY | ✅ 28-CASE-COUNTS.json (28-02) | 🟡 midway check at W2 (28-34): `vitest list` at `f6a4c45f` gives unit 988, integration 117, realpath 1542 against the 28-PRUNE-LIST.md tally's 973, 117, 1542. Unit's +15 is test/unit/infra/contractRead.test.ts (28-08, added before 28-14 started the tally). The end count is 28-54 |
| TEST-08 | six properties, fixed seed in CI | unit / real-path | new property files, `CI=1` | ❌ W0 | ⬜ pending |
| TEST-09 | mutation score once | one-time | Stryker in the throwaway clone; reports in the phase folder | — | ⬜ pending |
| TEST-10 | per-area branch floors on the merged run | gate | `vitest --merge-reports … && node scripts/check-coverage-floors.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

Plans that build and prove each row (planner, 2026-12-21; every task carries its own `<automated>` check with a stated failing direction): QUAL-01 28-09..28-12, 28-35..28-43; QUAL-02 28-09 (+ test sites in their rewrite or lint plans); QUAL-03 28-05..28-08; QUAL-06 28-44; QUAL-07 28-12, 28-41, 28-42; TOOL-08 28-04, 28-43; TEST-06 28-14..28-31, 28-37..28-41; TEST-07 28-02, 28-03, 28-15..28-33, 28-54; TEST-08 28-46; TEST-09 28-47..28-49; TEST-10 28-50..28-54. Wave gates: W1 28-13, W2 28-34, W3 28-45, W4 28-55; fork run 28-56. Wave 0 items: contractRead and its tests 28-08; gate scripts 28-14, 28-44, 28-50; register tool 28-01; installs 28-04.

---

## Wave 0 Requirements

- [ ] `src/infra/contractRead.ts` and `test/unit/infra/contractRead.test.ts` (raw-check cases from RESEARCH Pattern 1)
- [ ] Gate scripts: type-coverage wrapper, coverage-floors script, fake-ban gate extension (each with a one-time demonstration in a SUMMARY, no permanent self-test, D-02)
- [ ] Register tool: `CLOSURE_RECORD_PHASES` gains `'28'` and an operator won't-fix outcome (D-21)
- [ ] Tool installs pinned exactly: lefthook 2.3.3, type-coverage 2.31.3, fast-check 5.0.1, abitype 1.3.0 (D-13); jsdom 31.3.0 and `@testing-library/{react 16.3.3, dom 10.4.2, user-event 14.6.15}` (D-20)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Fork run on the final code | R15 (AC-43) | needs the operator's fork RPC; the one allowed network use | operator runs `npm run test:fork` on the final code commit; results saved in the phase folder |
| Old-scripts list | R14 (AC-39) | operator decision | D-15 stop 1, before any of the ten files is cleaned |
| Won't-fix and unreachable-branch lists | R8, R12 (AC-25, AC-37) | operator decision | D-15 stop 2, after coverage is measured on the rewritten tests |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
