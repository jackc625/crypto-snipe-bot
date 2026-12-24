---
phase: 28-lint-zero-real-path-test-quality
plan: 55
subsystem: testing
tags: [wave-gate, W4, coverage-floors, TEST-08, TEST-09, TEST-10, AC-42]
status: complete
requires: [28-54]
provides:
  - W4 gate record gate/W4-GATE-RESULT.json (wave W4R, gate_fail 0, coverage floors judged on the same run)
  - validation map complete except the fork run
affects: [28-56]
tech-stack:
  added: []
  patterns:
    - "A child whose exit flush is tested waits, event loop blocked, until the parent has received its first log line"
key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/gate/W4-GATE-RESULT.json
  modified:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md
    - test/unit/initGuards.test.ts
    - test/unit/fixtures/initLoggerChild.ts
key-decisions:
  - "28-55: the W4 gate failure was a race in a test, not in the bot: the logger test's child now waits until its first line has arrived; its assertions are unchanged"
requirements-completed: [TEST-08, TEST-09, TEST-10, QUAL-01, QUAL-06]
coverage:
  - id: D1
    description: "The W4 wave gate passes on the final code, with the coverage floors judged on its one suite run"
    requirement: TEST-10
    verification:
      - kind: other
        ref: "bash .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh W4R <outdir>"
        status: pass
    human_judgment: false
  - id: D2
    description: "The validation map has evidence for every row except the operator's fork run"
    verification:
      - kind: other
        ref: "grep -q W4 .planning/phases/28-lint-zero-real-path-test-quality/28-VALIDATION.md"
        status: pass
    human_judgment: false
actuals:
  tokens: 4832
  tasks: 2
  commits: 3
commits: 3
plan_head_before: 13bfe1b18ff29fc2286a59e0a6c24bc074aba75d
plan_head_after: fa403dc0129f0152f5980df2fb80f474e59acfa1
duration: 37 min
completed: 2026-12-22
---

# Phase 28 Plan 55: W4 wave gate Summary

**The W4 gate passes at `92c690c6`: 3362 of 3362 tests, all 152 recordings equal, and all five coverage floors met on the same run. It passed on its second run. The first failed one test, whose child process depended on timing. `src/` is unchanged.**

## Gate result (run 2, W4R, head `92c690c6`)

- All 23 steps exit 0, none null. 22:28 to 22:43 UTC; the suite took 755 s with coverage.
- Suite: 584 files, 3362 tests, 0 failed, 0 skipped. `data/` untouched.
- Recordings: 152 of 152 match. Census: 17 signing sites (floor 17), 0 problems. Fake ban: 0 violations, 0 PENDING files. Lint: 0 errors, 0 warnings over 1110 files.
- `CI` was unset, so the 11 property cases drew fresh seeds. All passed in both runs.

| Area | Branches covered | Floor |
|---|---:|---:|
| buy | 99.6390% | 99 |
| exit | 99.6315% | 99 |
| anti-rug | 98.9273% | 98 |
| nonce | 100% | 100 |
| submission | 99.6863% | 99 |

| Folder | Type coverage | Floor |
|---|---:|---:|
| src | 99.3646% | 99.3 |
| test | 99.5462% | 99.5 |
| scripts | 99.5534% | 99.5 |
| dashboard/src | 99.6682% | 99.6 |

## Run 1 (W4, head `13bfe1b1`)

One test failed: `test/unit/initGuards.test.ts`, "LOG_LEVEL=warn: after initLogger, a child made at load writes the same lines as today". The floors step failed only because Vitest writes no coverage report when a test fails. The other 21 steps passed.

**Cause.** pino's default output hands its first line to a pool thread and buffers the lines after it. When the process exits, the exit flush prints the buffered lines at once. On a loaded machine that can happen before the pool thread has printed the first line, which then comes last. The test starts two such children and compares their order.

**Shown once.** With the thread pool kept busy, the first line came last every time it was tried, both for the bot's logger and for the plain pino logger it is compared with. No line was missing. So the bot's logger does not differ from pino's default.

**Fix (`92c690c6`).** The child stops after its warn line, with its event loop blocked, until the parent has received the first line. All later lines are then still buffered at exit, which is what the test is about. The assertions did not change.

## Seen, not registered

The bot itself has the same property. If it exits right after logging on a busy machine, the line being written at that moment can appear after the later ones. Each line carries its time, and none was missing in the demonstration. This is pino's default, and the bot had it before Phase 27.

## Task Commits

1. **Task 1:** `92c690c6` (test fix), `b2496496` (gate result)
2. **Task 2:** `fa403dc0` (validation map)

## Deviations from Plan

1. **[Rule 1 - Bug] The timing-dependent logger test**, described above. Files: `test/unit/initGuards.test.ts`, `test/unit/fixtures/initLoggerChild.ts`. Checked with its own file (21 of 21), typecheck and ESLint, then the one gate re-run.
2. **The Wave 0 list in the validation map is ticked and the manual-only table has a Result column.** The plan asks for the answers of stops 1 and 2, and the table had no place for them. The frontmatter and the sign-off list are left for `/gsd-validate-phase`.

No change to what a gate or checker accepts.

## Known Stubs

None.

## For the operator

- **Next is 28-56, your fork run** on the final code. It is the only validation row still pending.
- **CI has not run yet.** This gate ran on Windows; CI runs on Linux after the push.
- **Still waiting for your answer:** the 21 "not reached" coverage rows of 28-52 (8) and 28-53 (13). They count as uncovered, and all floors pass with them.

## Self-Check: PASSED
