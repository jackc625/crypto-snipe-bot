---
phase: 28-lint-zero-real-path-test-quality
plan: 45
subsystem: testing
tags: [wave-gate, W3, QUAL-01, QUAL-06, QUAL-07, TOOL-08, AC-42]
status: complete
requires: [28-44]
provides:
  - W3 gate record gate/W3-GATE-RESULT.json (gate_fail 0, lint and type coverage blocking)
  - validation rows QUAL-01, QUAL-06, QUAL-07 and TOOL-08 green
affects: [28-46, 28-55]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/gate/W3-GATE-RESULT.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md
    - test/unit/env/entryEnvFirst.test.ts
    - scripts/check-recordings-compared.ts
    - scripts/signing-census-exceptions.json
decisions:
  - "28-45: the two AUD-SCRIPTS-002 rows of the signing census name the .send call form that 28-36 introduced; same two sites, counts and decision records, floor 17 unchanged"
requirements-completed: [QUAL-01, QUAL-06, QUAL-07, TOOL-08]
coverage:
  - id: D1
    description: "W3 wave gate passes with lint and type coverage blocking"
    requirement: QUAL-01
    verification:
      - kind: other
        ref: "bash .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh W3 <outdir>"
        status: pass
    human_judgment: false
  - id: D2
    description: "Validation map records W3 and the QUAL-01, QUAL-06, QUAL-07 and TOOL-08 evidence"
    verification:
      - kind: other
        ref: "grep -q W3 .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md"
        status: pass
    human_judgment: false
metrics:
  duration: 27m
  completed: 2026-12-22
estimate:
  tokens: 45000
  tasks: 2
actuals:
  tokens: 3600
  tasks: 2
  commits: 5
plan_head_before: 898f7014d321406f595ecc1ed7645e65c3628bee
plan_head_after: e44fa9f1dbd87e267e32d9863610d5a6050cb9a4
---

# Phase 28 Plan 45: W3 wave gate Summary

The W3 gate passes at `61f46eb1` with lint and type coverage as blocking steps. It passed on its second run; the first run failed three checks, all left over from earlier plans of this wave.

## Gate result (run 2, head `61f46eb1`)

- Suite: 536 files, 3112 tests, 3112 passed, 0 failed, 0 skipped.
- Recordings: 152 of 152 tracked recordings match, 0 differ.
- Census: 17 transaction-signing sites (15 locked, 2 unlocked), floor 17, 0 problems.
- Fake-ban gate (`check-realpath-mocks`): exit 0, 0 violations, 0 PENDING files.
- Lint: exit 0, 0 errors and 0 warnings over 1056 files.
- Type coverage: exit 0. src 99.3646, test 99.5297, scripts 99.5489, dashboard/src 99.6682.
- `verify-prod-untouched`: verdict untouched (T-28-62).
- Every other step exit 0. Coverage floors: exit null, W4 only.

## Run 1 (head `898f7014`): three failures

| Failure | Cause | Fix |
|---|---|---|
| `test/unit/env/entryEnvFirst.test.ts` (c) | 28-44 added `scripts/check-type-coverage.ts` without listing it as an env-free script | `7b55db32` adds its row |
| `test/unit/recordingsComparedGate.test.ts`, 4 of 19 self-test cases | 28-43 gave `serializer.ts` a relative import of `src/infra/guardReads.ts`; the self-test's temp copy of the serializer could not resolve it | `b88021bd` resolves the copy's imports from the real file |
| `check-signing-census`, 4 problems | 28-36 wrote the two signing calls of `scripts/recover-sell-ladys.ts` as `getFunction(name).send(...)`, which changed their census keys | `61f46eb1` renames the two keys in `signing-census-exceptions.json` |

Everything else passed in run 1, including the recordings comparison. No `src/` file changed in this plan.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 | `7b55db32` | test(28-45): check-type-coverage.ts named as an env-free script |
| 1 | `b88021bd` | chore(28-45): recordings self-test loads the serializer's relative import |
| 1 | `61f46eb1` | chore(28-45): census rows of recover-sell-ladys name the .send call form |
| 1 | `60484bba` | docs(28-45): W3 gate result |
| 2 | `e44fa9f1` | docs(28-45): validation map after W3 |

## Deviations from Plan

1. **[Rule 3 - Blocking] Three fixes before the re-run**, listed above. The plan allows a fix and one more run.
2. **Run 2 wrote to `C:/Users/jackc/AppData/Local/Temp/csb-28-W3-run2`**, not the plan's `csb-28-W3`, so run 1's logs were kept.
3. **Tracer gate:** Task 1's verify command ran once, on the passing record, and was not repeated.

**Change to what a gate accepts:** the signing census now allows the two unlocked sites in `recover-sell-ladys.ts` under their `.send` keys instead of the direct-call keys. They are the same two sites under AUD-SCRIPTS-002 (ESC-SCRIPTS-01, OD-68). A direct `contract.approve(...)` in that script would now fail the census.

## Checks run

- Wave gate: twice (run 1 failed, run 2 passed).
- For the fixes, once each: `npm run typecheck` 0; ESLint on the two changed `.ts` files 0; the two failing test files 7/7; `check-signing-census` 0 problems.

## Findings

None. No S0 to S4 finding, no rail change, no trading-behavior change.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: gate/W3-GATE-RESULT.json, and 28-VALIDATION.md with the W3 line and the four floors
- FOUND: 7b55db32, b88021bd, 61f46eb1, 60484bba, e44fa9f1
