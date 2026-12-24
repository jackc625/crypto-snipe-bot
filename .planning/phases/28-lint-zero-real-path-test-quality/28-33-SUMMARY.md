---
phase: 28-lint-zero-real-path-test-quality
plan: 33
subsystem: testing
tags: [carried-items, type-escapes, audit-render, test-identity, dashboard-render-tests, spawn-site-rail]

requires:
  - phase: 28-32
    provides: dashboard render test project (test/unit/dashboard/tsconfig.json, test/helpers/dashboardServer.ts)
provides:
  - the two IN-01 type escapes removed (singleton.test.ts, harnessCapture.test.ts)
  - AUD-TESTU-008 and AUD-TESTI-016 closed
  - AUDIT-FINDINGS.md renders triage records, a triage outcome table and the review records
  - test-identity.ts follows a describe-level rename (title_path_before / title_path_after)
  - the last cold import in a test body moved to beforeAll
  - all 11 R16 carried items settled, source entries updated
  - spawn-site rail green again; no dashboard test reads dashboard source
affects: [28-34, 28-43, 28-51]

actuals:
  tokens: 192561   # chars/4 over the realized diff; 23903 without the regenerated AUDIT-FINDINGS.md
  tasks: 3
  commits: 14
plan_head_before: 0f2c6f5bbbd5d55ff39943a0fe81d83d5072c17c
plan_head_after: 58d56df21667d3b2ffee40cf3e4b818b527a8b53

tech-stack:
  added: []
  patterns:
    - "A casing-alias load in a unit test goes through vi.importActual('<literal>'): the compiler takes the argument as a string (no TS1149), the spawn-site rail still checks the literal"
    - "Type-level contract checks: Record<Union, true> pins a union exactly; [A] extends [B] both ways checks a field's type"

key-files:
  created: []
  modified:
    - test/unit/guards/singleton.test.ts
    - test/realpath/harnessCapture.test.ts
    - test/unit/anti-rug/types.test.ts
    - test/unit/honeypotTypes.test.ts
    - test/unit/helpers.smoke.test.ts
    - test/unit/configEnvVar.test.ts
    - test/unit/dashboard/antiRugPushTypes.test.ts
    - test/unit/dashboard/tsconfig.json
    - tsconfig.json
    - test/helpers/riskRows.ts
    - test/integration/api/risk.test.ts
    - test/integration/api/trades.test.ts
    - .planning/audit/tools/render.ts
    - .planning/audit/tools/test-identity.ts
    - .planning/audit/AUDIT-FINDINGS.md
    - docs/TESTING.md

key-decisions:
  - "singleton.test.ts loads casing aliases with vi.importActual: a parameter passed to import() (the first form) fails the spawn-site rail, and the rail exemption list is not widened"
  - "harnessCapture binds the integer above 2^53 through a plain UPDATE; upsertExitState gets ExitStateParams and Date.now() as the write path does; no src/ type change"
  - "AUD-TESTU-008: no case deleted; every case in the two files is a compile gate npm run typecheck now runs"
  - "AUD-TESTI-016: txManager.fixtures.ts and both Mythril samples deleted (no test added for check-mythril-report.ts: a gate-script self-test is forbidden)"
  - "Phase 25 unused declarations: closed with evidence (already gone); the class is decided at 28-43"

requirements-completed: [TEST-07, QUAL-06]

duration: 20min
completed: 2026-12-22
status: complete
---

# Phase 28 Plan 33: Carried items and test-hygiene findings Summary

**All 11 R16 carried items are settled. The two IN-01 type escapes are gone without a cast. AUDIT-FINDINGS.md now renders the triage and review records, and test-identity.ts can follow a describe rename. AUD-TESTU-008 and AUD-TESTI-016 are closed. The spawn-site rail passes again, and no dashboard test reads dashboard source.**

## Performance

- **Duration:** about 20 min
- **Started:** 2026-12-22T10:10:00Z
- **Completed:** 2026-12-22T10:29:26Z
- **Tasks:** 3, plus the 2 items the orchestrator assigned
- **Files modified:** 27

## Task Commits

1. **Task 1 (tracer): IN-01 type escapes**: `924402f7` (test), `7e1c280f` (docs). The singleton form was replaced in `a2a08c95` and harnessCapture made index-clean in `58d56df2` (see Deviations).
2. **Task 2: AUD-TESTU-008 and AUD-TESTI-016**: `139e3fad` (test, `Fixes:` both), `b28010de` (docs), `2726428e` (docs, closures).
3. **Task 3: render, test-identity, cold imports, R16 entries**: `cdb8498b`, `e3947498`, `49b1d55c` (test), `7a209506`.
4. **Orchestrator item (a), spawn-site exec**: `7e9ed697` (test).
5. **Orchestrator item (b), antiRugPushTypes**: `45b6d4e0` (test).
6. Entries for (a) and (b), plus the Phase 26 entry's final form: `7747b011`.

## R16 carried items

| # | Item | Source entry | Outcome |
|---|------|--------------|---------|
| 1 | AUDIT-FINDINGS.md has no triage records | Phase 23 deferred-items | Closed: `cdb8498b` |
| 2 | Cold imports in test bodies | Phase 23 deferred-items | Closed: `49b1d55c`. Every other file on the list was already rewritten or deleted, each with its commit cited in the entry. backupState's child is `node scripts/backup-state.ts --self-check` since `9e52e42e` |
| 3 | test-identity.ts cannot follow a describe rename | Phase 23 deferred-items | Closed: `e3947498`. The botWiring describe no longer exists (`ef557605`) |
| 4 | api.fixtures.ts type errors | Phase 23 deferred-items | Closed by 28-23 `ed99c765`; closing line added |
| 5 | inclusionReconciliation.test.ts type errors | Phase 23 deferred-items | Closed by 28-20 `8b17a20f` (already recorded) |
| 6 | Launch helpers on a legacy-fee node | Phase 23 deferred-items | Closed by 28-31 `3f377a1e` (already recorded) |
| 7 | Unused declarations in test files | Phase 25 deferred-items | Closed with evidence: 3 files deleted, 4 already clean (ESLint no-unused-vars, run once). The class is decided at 28-43 |
| 8 | IN-95, two harness registries named "registry" | Phase 25 deferred-items | On the 28-51 operator list; the facts are in 28-31-SUMMARY.md |
| 9 | The two IN-01 type escapes | Phase 26 deferred-items | Closed: `924402f7`, `a2a08c95` |
| 10 | cross-spawn advisory | Phase 27 deferred-items | Closed by 28-04 `e07b1a22` (already recorded) |
| 11 | WINDOWS.md entry 2 (honeypot V3 skip) | .planning/WINDOWS.md | Marked fixed 2026-12-22 by 28-30 `7731812f` (the ledger has no commit column) |

## AUD-TESTI-016 fixtures

| Fixture or case | Outcome |
|---|---|
| test/fixtures/chainConfig.ts and the comments citing it | Already gone |
| test/fixtures/mythril/sample-clean.json, sample-high.json | Deleted (`139e3fad`); nothing imported them |
| test/fixtures/txManager.fixtures.ts | Deleted (`139e3fad`). Its only importer was helpers.smoke.test.ts, whose three typeof cases are deleted too (28-PRUNE-LIST.md) |
| wsPush tautological chain_status_change case | Already gone (28-24 rewrite) |
| test/fork/teardown.ts | Already gone |

## AUD-TESTU-008 one-time demonstration

I made a scratch copy of types.test.ts with Test 5's `@ts-expect-error` removed (`test/unit/anti-rug/types.scratch-28-33.test.ts`, deleted afterwards and never committed), then ran `npm run typecheck` once. It exited 1:

```
test/unit/anti-rug/types.scratch-28-33.test.ts(109,15): error TS2322: Type '{ verdict: "safe"; }' is not assignable to type 'RugEvaluation'.
```

## Decisions Made

See key-decisions. OPERATOR-DECISIONS.md was not committed. Rendering it now differs from the committed file because of card changes made since the 25-26 render, not because of anything in this plan. The plan names only AUDIT-FINDINGS.md.

## Deviations from Plan

**1. [Rule 1 - Bug] Task 1's singleton form failed the spawn-site rail.** In `924402f7`, `importAlias(specifier)` passed a parameter to `import()`, and spawnSites.test.ts flagged it as `singleton.test.ts:34 dynamic import() with a non-literal specifier`. I found this while doing item (a). `a2a08c95` switches to `vi.importActual('<literal>')`: the rail checks the literal, and the compiler reads the argument as a plain string, so there is no TS1149. The Windows alias refusals still pass, and the rail is unchanged.

**2. [Rule 3 - Blocking] ESLint on the two Task 1 files.** The per-commit check failed on 27 problems that were already there: non-null assertions, void arrows, unsafe JSON member access, a template literal and a then-callback type. They were fixed in `924402f7` using `must()`, braces, `toHaveProperty`, `String()` and an `unknown` reader. The test behavior is the same.

**3. [Rule 1] Prettier reflowed docs/TESTING.md**, which is outside the format job's globs. `b28010de` restores the original text with only the fixture row removed.

**4. [Rule 2] Index-clean edited case.** The one index-access typecheck found new `writes[n]` reads in the harnessCapture case this plan changed. `58d56df2` reads them through `must()`. The file's other 9 index errors were already there and belong to 28-43.

**5. Comment fix outside the file list.** In test/realpath/modules/api/antiRug.test.ts, the comment that said the moved cases "read the dashboard source" now says what they do (`45b6d4e0`).

## Checks run (each once, unless a file changed after its run)

- `npm run typecheck`: pass after every code commit.
- The changed files' own tests: singleton (43, then 48 with spawnSites), harnessCapture 25, types/honeypotTypes/helpers.smoke 22, configEnvVar 12, risk+trades 17, antiRugPushTypes 6. All passed.
- spawnSites.test.ts: 1 failure before `a2a08c95`, passes after.
- ESLint on the changed files: 0 problems. `npm run check:realpath-mocks`: 0 violations, 48 PENDING, unchanged.
- `check.ts --self-test` 153/153, `check.ts --stage triage` PASS, `test-identity.ts --self-test` 16/16, and the render to a temp folder succeeded.
- `grep -rln readFileSync test/unit/dashboard` prints nothing.

## Issues Encountered

None beyond the deviations above. No new findings: no S0 to S4 was registered, and no test failed against the real code.

## Next Phase Readiness

The W2 gate (28-34) no longer has the spawn-site rail failure, and AC-26 is met for test/unit/dashboard. The case tally is now unit 973 (start 1335).

## Self-Check: PASSED
