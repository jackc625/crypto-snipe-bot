---
phase: 26-toolchain-esm
plan: 07
subsystem: infra
tags: [esm-prep, codemod, ts-specifiers, type-only-imports, erasable-syntax, gramjs, tsconfig]

requires:
  - phase: 26-toolchain-esm
    provides: "scripts and test children that load modules with import() (26-02, 26-04); tests that type-check (26-05, 26-06)"
provides:
  - "Every relative import, export, import(), import type, require and vi.mock-family specifier in src/, test/, scripts/ and the audit tools names its .ts file"
  - "src/, test/, scripts/ and the audit tools report 0 errors with verbatimModuleSyntax and erasableSyntaxOnly"
  - "The gramjs subpaths name index.js in both importers, both mock sets and the mock gate"
  - "One root tsconfig: tsconfig.bot.json and tsconfig.fork24.json are deleted"
affects: [26-08, 26-09, 26-10, 26-12, 26-15]

actuals:
  tokens: 153806
  tasks: 2
  commits: 4
plan_head_before: 7d9fb10c47f6d34533a86d32d4a90df7a8c1a85a
plan_head_after: 5264840ff477c2d0092e8fc3e05aa92526d2f4f5

tech-stack:
  added: []
  patterns:
    - "A relative specifier names its file, .ts included; a folder import names index.ts"
    - "A constructor declares its fields first in the class and assigns them right after super()"
    - "An import whose names are all types is `import type`, never `import { type X }`, which still loads the module"

key-files:
  created:
    - .planning/phases/26-toolchain-esm/deferred-items.md
  modified:
    - tsconfig.json
    - src/telegramListener.ts
    - src/exitEngine.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/mevStrategies/reconciliation.ts
    - scripts/check-realpath-mocks.ts
    - scripts/vitest.in-memory-mutant.config.ts
    - test/realpath/harness/setup.ts
    - test/unit/rails/spawnSites.test.ts
    - test/unit/guards/singleton.test.ts

key-decisions:
  - "singleton.test.ts imports its casing aliases as literals cast to string, and the spawn-site gate reads a literal through such a cast, so the gate needs no exemption"
  - "The module texts that gate self-tests write into temp folders keep their extensionless imports; they come with their own tsconfig or are only parsed"
  - "The in-memory mutant config uses Vitest 5's own fsModuleCache option in place of the deprecated experimental one"

patterns-established:
  - "A source rewrite that should change nothing is checked by compiling old and new text and comparing the JavaScript"

requirements-completed: [TOOL-04, TOOL-05]

coverage:
  - id: D1
    description: "Every relative specifier names its .ts file, and the codemod changed nothing outside the quotes"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "text comparison of the 678 edited files with 7d9fb10c, specifiers normalized, before formatting: all equal; 4,085 changed literals, all specifiers, all naming the file they named before"
        status: pass
      - kind: unit
        ref: "the plan's Task 1 command plus test/unit/guards/singleton.test.ts (30 files, 344 tests passed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "No syntax Node cannot strip, and type-only names are imported as types"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "the plan's Task 2 compiler command: 0 errors over src/, test/ and scripts/; the same flags over the 14 audit tools: 0 errors"
        status: pass
      - kind: other
        ref: "compiled JavaScript of the 17 rewritten constructors and 38 type-only names, old against new: identical"
        status: pass
    human_judgment: false
  - id: D3
    description: "The Telegram mocks still replace the real client"
    requirement: TOOL-05
    verification:
      - kind: unit
        ref: "the plan's Task 2 test command, telegramListener and realpathMockGate included (27 files, 247 tests passed)"
        status: pass
      - kind: other
        ref: "check-realpath-mocks on the tree: 0 violations; the rail ledger of the run has no denied network entry"
        status: pass
    human_judgment: false

duration: 18min
completed: 2026-12-14
status: complete
---

# Phase 26 Plan 07: .ts Specifiers and Strippable Syntax Summary

**4,085 relative specifiers in 678 files now name their `.ts` file, the source type-checks with 0 errors under `verbatimModuleSyntax` and `erasableSyntaxOnly`, and the tree is still CommonJS**

## Performance

- **Duration:** 18 min
- **Started:** 2026-12-14T22:33Z
- **Completed:** 2026-12-14T22:51Z
- **Tasks:** 2
- **Files modified:** 690

## Test results

| Run | Files | Tests | Failed |
|---|---|---|---|
| Task 1 command, first run | 29 | 301 | 1 (spawn-site gate, see Deviations) |
| Task 1 command plus `singleton.test.ts`, after the fix | 30 | 344 | 0 |
| Task 2 command | 27 | 247 | 0 |

## Type errors

| | Before | After |
|---|---|---|
| 26-05 command | 3 | 0 |
| The same plus `--verbatimModuleSyntax --erasableSyntaxOnly` | 57 (35 TS1294, 19 TS1484, 1 TS1202, 2 in the mutant config) | 0 |
| The new flags over the audit tools | 19 TS1484 | 0 |
| `tsconfig.json` and `dashboard/tsconfig.json` | not measured | 0 |

## The codemod

| Form | RESEARCH | Phase start | Edited |
|---|---|---|---|
| static import / export, value | 2,320 | 2,349 | 2,379 |
| static import / export, type-only | 143 | 143 | 149 |
| `import()` | 766 | 771 | 801, and 6 by hand |
| `typeof import('…')` and `import('…').X` | 156 | 156 | 136 |
| `vi.mock` | 365 | 363 | 363 |
| `vi.doMock` / `doUnmock` / `unmock` / `importActual` | 183 / 37 / 1 / 35 | same | same |
| `require('…')` | 36 | 37 | 1 |

"Phase start" was counted at e2db699b with a second script.

- **`require` and import types fell:** 26-02, 26-03 and 26-04 turned lazy `require` calls, many with an `as typeof import('…')` cast, into `import()`.
- **Value and type-only imports rose:** those plans and 26-06 added files and imports.
- **Differences at the phase start (value, `import()`, `vi.mock`, `require`):** my script counts slightly differently from the research script. The sources are the same. I did not trace each one.

### Text-only check

It ran after the codemod and before any hand edit or formatting. With the specifiers normalized, all 678 files equal their text at 7d9fb10c, line count and line endings included. The TypeScript parser found 4,085 changed string literals. All are specifiers, and each names the same file as before.

The checker first reported `honeypotDispatch.test.ts`. That was the checker's error: the file already wrote `/index`, and the normalizing step removed it on one side only.

### Changed by hand

| Place | Change |
|---|---|
| `test/realpath/ordering/identity.test.ts` | six `?realpath-second-copy` imports |
| `test/rails/probes/notifierProdPathProbe.ts` | three `load('…')` names |
| `test/realpath/fixtures/buyKillChild.ts`, `test/realpath/triage/fixtures/deliberateLauncherEntry.ts` | `require.resolve` |
| `dashboard/src/lib/` antiRugSurfaces, dryRunRows, pauseState (two), positionRows | five import lines |
| `test/unit/forkHarnessGuards.test.ts` | accepts a specifier with or without `.ts` |
| `scripts/check-realpath-mocks.ts`, `test/unit/realpathMockGate.test.ts` | the allowed list names `.ts` files |
| `scripts/red-proof-conversions.ts` | find and replace texts that quote import lines. 47 of 67 edits find their text, as before |
| `test/unit/guards/tsconfigCasing.test.ts`, `test/unit/ethersV6ToolboxConfig.test.ts` | read `tsconfig.json` |
| `test/unit/exitEngine/antiRugReason.test.ts` | a comment that named the deleted config |

The strings the research lists in `AUD-DB-007.test.ts` and `dbGuards.test.ts` are gone since 26-04.

### Files prettier reflowed

13 in Task 1, each because a line passed 160 characters: `src/main.ts`, `src/preflight.ts`, `scripts/red-proof-conversions.ts`, AUD-EXIT-001, -002, -004, -005 and -014, `deliberateBuyAffordability`, `deliberateBuyArmMonitoring`, `noDoubleBuyReconcile`, `exitInclusionLadder` and `noDoubleSellReconcile`.

## The 17 constructors

| File | Class |
|---|---|
| `src/bot.ts` | `BuySkipError` |
| `src/exitEngine.ts` | `ExitPreemptedByAntiRug`, `ExitAttemptRecorder` |
| `src/utils/exitAbort.ts` | `ExitAbort` |
| `src/utils/mevStrategies/reconciliation.ts` | `FeeMarketUnavailableError`, `GasPriceCeilingError` |
| `src/utils/mevStrategies/types.ts` | `TakeoverLostRaceError`, `ReplacementBelowBumpError`, `BuyGasAboveMaxError` |
| `scripts/check-empty-files-selftest.ts` | `Repo` |
| `scripts/db-upgrade.ts` | `ChangedSinceBackupError` |
| `scripts/forensic-db.ts` | `ForensicFailure` |
| `test/fork/phase24/forkCaptureRelay.ts` | `ForkCaptureRelay` |
| `test/integration/wsReconnect.test.ts` | `MockJsonRpcProvider`, `MockWallet` |
| `test/realpath/env/envMatrix.test.ts` | `ExitCalled` |
| `test/unit/forkKit.test.ts` | `RpcErrorAnswer` |

Nine are in `src/`, in five files. The JavaScript TypeScript emits for each file is identical before and after, so the fields, their order and the assignments are what production runs today.

## Proof text

All 472 calls (457 `fixedBug`, 15 `knownBug`) are identical to 7d9fb10c, read with the TypeScript parser after all four commits. No proof record, hash or recording changed.

## Suppressions and casts under test/

`@ts-` directives 19, `as any` 172, `as unknown as` 510: the same as before. The total in `src/`, `scripts/` and the audit tools is also unchanged (52). Six upcasts `'…' as string` were added in `singleton.test.ts`.

## Task Commits

1. **Task 1 (tracer): `.ts` specifiers everywhere** - `8bdefcc6` (refactor), `6d420b53` (test, the gate failure left by 26-05)
2. **Task 2: type-only imports and strippable syntax** - `b6f3523b` (refactor)
3. **Task 2: the gramjs subpaths and their mocks, alone** - `5264840f` (refactor)

## Decisions Made

- The gate self-tests write small modules into temp folders. Their texts keep extensionless imports (`check-signing-census.ts`, `AUD-SCRIPTS-002`, `AUD-SCRIPTS-021`, the audit `check.ts`, `revert-proof.ts` and others).
- `AUD-EXIT-023.test.ts` had an `import { type X }` that the compiler accepts but that would load the module at run time. It is `import type` now. A scan found no other.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The spawn-site gate failed on an import from 26-05**
- **Found during:** Task 1
- **Issue:** `b6400d26` (26-05) made `singleton.test.ts` build its alias specifiers at run time. The spawn-site gate refuses an import it cannot read, and 26-05 did not run that gate.
- **Fix:** The aliases are literals again, as before 26-05, cast to string so the compiler does not read one file under two casings. The gate reads a literal through a cast. It still refuses a computed specifier or a banned module behind a cast, with a case for each.
- **Verification:** the 30-file run above
- **Committed in:** `6d420b53`

**2. [Rule 1 - Bug] The in-memory mutant config used an option Vitest 5 has deprecated**
- **Found during:** Task 2
- **Issue:** One of its two type errors was real. Vitest 5 moved `experimental.fsModuleCache` to `fsModuleCache`. The old name still works, with a warning, so no mutated module was cached.
- **Fix:** the new name; the merged config is typed through its own constant
- **Verification:** the loaded config shows the cache off and the four projects
- **Committed in:** `b6f3523b`

**Total deviations:** 2 auto-fixed (1 blocking, 1 bug).
**Impact on plan:** None on scope.

## Issues Encountered

- The Task 2 run logs "getBlockNumber is not a function" and "socket hang up" from stub providers. 26-05 recorded the same lines.
- Both runs show `notifier-refused` entries for Telegram (4 and 2). They come from `src/utils/notifier.ts` refusing to post an alert under Vitest, before any request. They are not the gramjs client. The denied network entries of the Task 1 run are the rail tests' own targets (192.0.2.1 and `rail-probe.invalid`).
- 20 of the 67 edits in `red-proof-conversions.ts` did not find their text before this plan either. Recorded in `deferred-items.md`.

## Not Run

- `wsReconnect.test.ts`, `envMatrix.test.ts` and the real-path tests that use the changed Telegram mocks. The plan names none of them. They run in 26-08.
- The self-tests of the signing census (its `fs` import changed), `db-upgrade`, `forensic-db` and `check-empty-files`.
- The audit tools. They type-check; 26-09 runs them.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **For 26-08:** the real-path mock gate (0 violations), the vi.mock path gate (654 calls in 622 files, 0 violations) and the cycle check (128 modules, 449 dependencies, 0 violations) passed here. The census was not run.
- **For 26-09:**
  - `src/guards/directEntry.ts` line 48, README, `docs/ARCHITECTURE.md`, `docs/CONFIGURATION.md` and `docs/DEVELOPMENT.md` still name `tsconfig.bot.json`.
  - The census self-test patches `fs` through `import fsModule from 'fs'`. As an ES module it also needs `syncBuiltinESMExports()`.
  - `npm run build` now emits nothing, because `noEmit` is set.
- **For 26-15:** `.github/workflows/test.yml` lines 110-111 still type-check with the deleted `tsconfig.bot.json`, so CI fails at that step until the line goes. Nothing is pushed before then.
- No finding ID was raised.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-14*

## Self-Check: PASSED
