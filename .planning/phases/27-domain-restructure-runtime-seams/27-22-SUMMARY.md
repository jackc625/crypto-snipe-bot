---
phase: 27-domain-restructure-runtime-seams
plan: 22
subsystem: testing
tags: [wave-gate, w3, check-restructure-commit, invariant-rule, d-38, od-63, vitest, realpath]
status: complete

requires:
  - phase: 27-21
    provides: "Wave 3 runtime seams complete (OD-63 settings validation, init seam, timer registry, loop guards, AUD-API-012)"
provides:
  - "W3-GATE-RESULT.json: Wave 3 full gate, gate_fail 0 (run 2 at 0fa1361f)"
  - "D-38: one pinned comment-only exception (040589e, test/realpath/ordering/boot.test.ts) in the invariant-file rule"
  - "Three triage tests brought in line with OD-63's boot settings validation (no assertion weakened)"
  - "27-VALIDATION.md task rows 27-10..27-22 green; STRUCT-04, QUAL-04, QUAL-05 rows' final test paths"
affects: [27-23 onward (Wave 4 break-ups), 27-33 W4 gate, 27-34 W4R gate]

actuals:
  tokens: 13200
  tasks: 2
  commits: 7
plan_head_before: 2793950b654af3913cd9033ebbbaacd0e40db82b
plan_head_after: fcf3359855fde560ac7be1bdf557b69e59d37f87

tech-stack:
  added: []
  patterns:
    - "Pinned single-commit, single-file exception next to a strict rule, accepted only on an AST code-token comparison with comments removed"
    - "A test whose setup lags the OD-63 boot validation reads the refusal with bootRefusal (AUD-DB-001 fixture) and keeps the later checks on a scenario built valid, then switched"

key-files:
  created:
    - .planning/phases/27-domain-restructure-runtime-seams/W3-GATE-RESULT.json
  modified:
    - scripts/check-restructure-commit.ts
    - test/realpath/triage/AUD-ANTIRUG-038.test.ts
    - test/realpath/triage/AUD-ANTIRUG-017.test.ts
    - test/realpath/triage/AUD-BUY-006.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-VALIDATION.md

key-decisions:
  - "D-38 (operator, 2026-12-17): the restructure judge accepts exactly commit 040589e on exactly test/realpath/ordering/boot.test.ts, and only while the file's code tokens are unchanged once comments are removed; history unchanged, the rule stays strict everywhere else"
  - "Three gate-run-1 failures were tests whose setup or refusal reading lagged OD-63 (27-17 schema validation, run in loadGraph since 27-19). Each was fixed in its own test(27-22) commit; no assertion was weakened and no src/ change was made"

patterns-established:
  - "Recorded exception = full SHA + exact path + a content condition, cited to its ruling, with no list or wildcard"

requirements-completed: [STRUCT-04, QUAL-04, QUAL-05]

coverage:
  - id: D1
    description: "W3 full gate passes once (GATE_FAIL=0) with every recording equal and recording changes only in allowed behavior commits"
    requirement: "QUAL-04"
    verification:
      - kind: other
        ref: "bash .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh W3 $TEMP/27-W3 (run 2)"
        status: pass
  - id: D2
    description: "D-38 pinned exception in the invariant-file rule; the judge passes 040589e with the exception line, all 337 phase-27 commits pass"
    requirement: "STRUCT-04"
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --phase 27"
        status: pass
  - id: D3
    description: "Validation map Wave 3 rows marked"
    requirement: "QUAL-05"
    verification:
      - kind: other
        ref: "grep -cE '^\\| 27-(1[0-9]|2[0-2])-T[0-9]+ .*✅ green' 27-VALIDATION.md = 37"
        status: pass

duration: ~70 min (continuation, after the operator's D-38 ruling)
completed: 2026-12-17
---

# Phase 27 Plan 22: W3 Gate Summary

**Wave 3 passed one full gate (GATE_FAIL=0, 2957/2957 tests, 152/152 recordings matched, census 17). This came after the operator's D-38 ruling added a pinned exception for one comment-only edit to an invariant file, and after three triage tests whose setup lagged OD-63's boot settings validation were fixed.**

## The stop, the ruling and the resolution

**Stop (previous agent, at HEAD 2793950b).** The quick checks before the gate passed, except `node scripts/check-restructure-commit.ts --phase 27`. It judged 332 commits, and 1 failed:

```
FAIL invariant 040589e "refactor(27-20): shutdown drains, then disposes the timer registry, then closes the database; ..." test/realpath/ordering/boot.test.ts: invariant test file changed outside a move commit, first at line 311 (AC-47)
```

The orchestrator checked the diff. It changes comments only: 3 comment lines became 4 near line 311, updating the stale note about the two 5-minute intervals that the registry now disposes. The branch was not pushed, and 35 commits follow 040589e. The previous agent stopped with a blocking-human checkpoint (D-14: an invariant-file edit outside a move commit is a stop).

**Ruling (operator, 2026-12-17), recorded as D-38 in 27-CONTEXT.md.** The answer, verbatim: "A: one pinned exception (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's.

**Resolution.**
- `250c1b97` `fix(27-22)`: `judgeInvariant` holds one pinned entry, the full SHA `040589e785ddf4f9ef43315e69e8e20da694af37` and the exact path `test/realpath/ordering/boot.test.ts`, with a comment citing D-38. The entry applies only to a non-move, non-test commit that modifies the file. It passes only when `sameCodeIgnoringComments` holds: the TypeScript AST leaf tokens (`leaves()`, which skips JSDoc nodes and never sees comment trivia) are equal at the commit and at its parent. It then prints `PASS invariant (pinned exception D-38, comment-only) 040589e <path>`. Any other commit or file, or a code difference in this one, fails with the reason "D-38 covers comments only". There is no list and no wildcard. The header doc names the exception.
- `b8335492` `docs(27-22)`: D-38 is recorded after D-37 under "Mid-execution rulings".

### One-time demonstration (no permanent test, D-02)

(a) The judge over `--phase 27` after the fix (scratchpad log `d38-judge.log`, then the gate's own step):

```
PASS invariant (pinned exception D-38, comment-only) 040589e test/realpath/ordering/boot.test.ts
PASS invariant 040589e "refactor(27-20): shutdown drains, then disposes the timer registry, then closes the database; the grace timer is the named backstop (AC-41, AC-42, D-17)"
check-restructure-commit: 332 commits judged, 0 failed
```

(b) A fixture repository cannot reproduce the pinned SHA, because the SHA is a hash of the commit's content. So the comparison function was exercised directly from a script outside the repository (`C:\Users\jackc\AppData\Local\Temp\claude\s\711565351850\scratchpad\d38-demo.ts`). It reads the real file at 040589e and at its parent from git:

```
OK  real 040589e parent vs commit (comment-only): sameCodeIgnoringComments=true (expected true; inputs differ=true)
OK  040589e + code change (toBe(false) -> toBe(true)): sameCodeIgnoringComments=false (expected false; inputs differ=true)
OK  040589e + extra comment-only edit: sameCodeIgnoringComments=true (expected true; inputs differ=true)
OK  "//" inside a string literal changed: sameCodeIgnoringComments=false (expected false; inputs differ=true)
OK  block comment moved and changed: sameCodeIgnoringComments=true (expected true; inputs differ=true)
d38-demo: 5 cases, 0 unexpected
```

A code change to the pinned file at the pinned commit is therefore not equal, so the judge rejects it. The string-literal case shows that the comparison is token-based, not a line regex.

## Gate runs

**Quick checks after D-38** (typecheck, format:check, knip, check:vi-mock, check:cycles, check:deps, check:commits, check-restructure-commit --phase 27): all exit 0, 334 commits judged, 0 failed.

**Run 1 at b8335492: GATE_FAIL=1.** Every step passed except the full railed suite: 2957 tests, 2951 passed, 6 failed in 3 triage files. Recordings matched 152/152, check:commits passed, the census was 17, and the invariant tests showed 0 problems. The run is kept at `$TEMP/27-W3-run1`. Each failure was diagnosed by running its file alone:

| File | Failing cases | Cause | Fix commit |
|------|---------------|-------|------------|
| AUD-ANTIRUG-038 | long-failed-attempt-not-retried (`process.exit unexpectedly called with "1"` from validateEnvVars in loadGraph) | The scenario sets MEV_CONFIRM_WINDOW_MS=320000 on the test env's WATCHDOG_BUDGET_MS=60000. The CR-17 cross-key rule (floor at least window + RPC_TIMEOUT_MS) refuses that pair. The real boot refused it before OD-63 too (assertEnvNumbers in startMultiChainBot), but this scenario never booted. Since 27-17 the schema validation includes cross-key rules, and since 27-19 the harness runs it in loadGraph. | `13c5089b`: WATCHDOG_BUDGET_MS=335000, the smallest floor accepted. This changes nothing measured: exitGiveUpMs = max(floor, ladder bound), and the ladder already holds the 320 s window plus more. 1/1 alone. |
| AUD-ANTIRUG-017 | gas-multiplier-unbounded (`refused: false`) | ETH_ANTIRUG_GAS_MULTIPLIER=1000 is now refused by the boot validation (fatal line + exit 1) before the registry throws. buildWith only caught a thrown error. | `98c157a3`: buildWith takes the key and uses `bootRefusal` (the 27-21 AUD-TX-019 approach, stricter: any other failure or exit is rethrown). The expected text is unchanged and still matches. 3/3 alone. |
| AUD-BUY-006 | 3 boot-refusal cases + listener-not-configured | With the listener configured, a missing, blank or unknown TELEGRAM_ALLOW_MODE is now refused at the boot validation (requiredWhen and the allowed values are in the schema since 27-17), before startMultiChainBot. The listener-not-configured case built its scenario with the listener configured and no mode. | `0fa1361f`: expectRefusal first reads the validation refusal through `bootRefusal` (same expected message, four values, no preflight line). It then keeps every earlier assertion on startMultiChainBot's EnvRuleError and on the listener's own refusal, on a scenario built under the test env's mode with the bad value applied. Listener-not-configured builds under the test mode, then removes the mode with the session. Its earlier assertions are kept, plus a new check that the schema validation reports no TELEGRAM_ALLOW_MODE problem (D-10's "required only then" at both checks). 9/9 alone. |

All three follow the OD-63 ruling: the refusal is the settings validation's fatal line and exit 1, read with the `bootRefusal` fixture approach from test/realpath/triage/fixtures/AUD-DB-001-limits.ts. No src/ file changed, no recording changed, and no assertion was weakened. None of the three files is an AC-47 invariant file. After each fix commit the quick checks all exited 0 (335, 336 and 337 commits judged, 0 failed).

**Run 2 at 0fa1361f: GATE_FAIL=0** (13:35:22Z to 13:55:04Z, about 20 min). Every step exited 0, and check:sizes was null at W3 as designed:
- Suite: 491 files, 2957 tests, 2957 passed, 0 failed, 0 skipped.
- Recordings: `outcomes: match 152, written 0, differs 0, absent 0, error 0; tracked recordings matched: 152 of 152`.
- check:commits: `58 non-merge commit(s) touch it ... 0 violation(s)`, RESULT PASS (AC-10, AC-32: recording changes only in behavior commits).
- check-restructure-commit --phase 27: 337 commits judged, 0 failed. The D-38 exception line is printed.
- Census: `check-signing-census: 17 transaction-signing sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17; ... 0 problem(s)`.
- Invariant tests: `7 baseline files (37 tests, measured at f7d80539), 0 with a problem` (AC-47, AC-48).
- check:smoke, check.ts triage and phase24 through wave D, check:deps, format:check, knip, check:cycles, and the clean-tree check all pass.
- Expected figures: schema version 18 ("Created chain_stop table (schema version 18)", no 19). `red-proof-conversions.ts --check-manifest` shows 16 failing rows, all `find-not-once`, the same count 27-13 and 27-14 left.

## Task Commits

1. **D-38 exception**: `250c1b97` (fix), `b8335492` (docs, the ruling record)
2. **Gate run 1 fixes**: `13c5089b`, `98c157a3`, `0fa1361f` (test)
3. **Task 1: W3 gate record**: `a3e3337e` (docs)
4. **Task 2: validation map**: `fcf33598` (docs). 37 task rows 27-10-T1 to 27-22-T2 are green. In the 8 STRUCT-04, QUAL-04 and QUAL-05 rows, File Exists now shows their final test paths, all of which ran green in gate run 2. Their Status cells stay pending as the plan scopes, for the phase-end verification.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug, test lag] Three triage tests failed gate run 1 under the approved OD-63 validation**
- **Found during:** Task 1 (gate run 1)
- **Issue:** see the table above
- **Fix:** one test(27-22) commit per file, each citing OD-63. Quick checks passed after each, then gate run 2.
- **Files modified:** test/realpath/triage/AUD-ANTIRUG-038.test.ts, AUD-ANTIRUG-017.test.ts, AUD-BUY-006.test.ts
- **Commits:** 13c5089b, 98c157a3, 0fa1361f

**2. [Operator ruling D-38] Pinned exception in the restructure judge**
- **Found during:** quick checks before the gate (previous agent's stop)
- **Fix:** applied as ruled; see above. Commits 250c1b97 and b8335492.

The gate ran twice (D-02 allows a re-run only after a fix commit, with the quick checks first). Both runs are recorded.

## Issues Encountered

None open. An observation, not changed: the listener-not-configured case can only be reached after load. TELEGRAM_SESSION is a required setting at the boot's presence check, so a real boot with an unconfigured listener stops at "Missing required environment variables" before D-10's mode rule applies. The case's existing comment already notes this ("src/config.ts still lists the three listener keys as required at its load"). This is unchanged by Phase 27, and it is not a capital-safety issue.

## Next Phase Readiness

Wave 3 is closed by one full gate. Wave 4 (the break-ups, 27-23 onward) starts from HEAD fcf33598. The branch is not pushed.

## Self-Check: PASSED

- FOUND: .planning/phases/27-domain-restructure-runtime-seams/W3-GATE-RESULT.json (gate_fail 0, wave W3, suite.failed 0)
- FOUND: scripts/check-restructure-commit.ts (D38_SHA, sameCodeIgnoringComments)
- FOUND commits: 250c1b97, b8335492, 13c5089b, 98c157a3, 0fa1361f, a3e3337e, fcf33598 (all ancestors of HEAD)
