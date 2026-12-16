---
phase: 27-domain-restructure-runtime-seams
plan: 07
subsystem: database, config, chain (restructure splits)
tags: [restructure, split, sqlite, better-sqlite3, chain-registry, env-specs, verbatim-extraction, source-graph]
status: complete

requires:
  - phase: 27-06
    provides: every infra and foundation file at its approved path (src/infra/db/, src/config/, src/chain/index.ts)
provides:
  - src/infra/db/ split into connection + 7 per-table modules behind an unchanged 105-name barrel
  - src/infra/db/legacyDataUpgrade.ts split out of the schema module
  - src/config/ env-spec module split into envSpecs, chainEnvSpecs, envRules, envParse and crossKeyRules behind the unchanged 28-name envNumber.ts surface
  - src/config/requiredEnv.ts split out of the legacy config module (REQUIRED_ENV_VARS alone with its validator)
  - src/chain/ types, templates, allowlists, context and registry modules; src/chain/index.ts a pure barrel of the old 21-name surface
  - test/helpers/sourceGraph.ts moduleGroup / moduleGroupExporting (a split file = its entry plus its private fragments, D-37)
affects: [27-08, 27-14, 27-15, 27-19, 27-25, 27-22 wave gate]

actuals:
  tokens: 121800
  tasks: 3
  commits: 11
plan_head_before: 1d09770076c0dff82d17da99e65bce9f9d7b0c79
plan_head_after: e22193e2b82f99007552bf17281d76b1d032a323

tech-stack:
  added: []
  patterns:
    - "Split by verbatim extraction with a scratch helper: statements by start line from 27-PLACEMENT.md section 2, imports derived from the type checker, `export` added only where needed, prettier after"
    - "A split file's surface keeps its old export set exactly (checked by name and type-ness before each commit)"
    - "Source-graph tests see a split file as one group: the entry module plus the modules only the group imports (R-FRAGMENT, D-37)"

key-files:
  created:
    - src/infra/db/connection.ts
    - src/infra/db/trades.ts
    - src/infra/db/pnl.ts
    - src/infra/db/exitState.ts
    - src/infra/db/buyIntents.ts
    - src/infra/db/antiRug.ts
    - src/infra/db/controlState.ts
    - src/infra/db/exitAttempts.ts
    - src/infra/db/legacyDataUpgrade.ts
    - src/config/envSpecs.ts
    - src/config/chainEnvSpecs.ts
    - src/config/envRules.ts
    - src/config/envParse.ts
    - src/config/crossKeyRules.ts
    - src/config/requiredEnv.ts
    - src/chain/types.ts
    - src/chain/templates.ts
    - src/chain/allowlists.ts
    - src/chain/context.ts
    - src/chain/registry.ts
  modified:
    - src/infra/db/index.ts
    - src/infra/db/dbSchema.ts
    - src/config/envNumber.ts
    - src/config/legacy.ts
    - src/chain/index.ts
    - test/helpers/sourceGraph.ts
    - test/realpath/env/envMatrix.test.ts
    - test/unit/envNumberScan.test.ts
    - test/unit/envExampleReadSync.test.ts
    - scripts/red-proof-conversions.ts
    - test/realpath/triage/fixtures/scriptsStatic.ts
    - test/realpath/triage/AUD-SCRIPTS-002.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md

key-decisions:
  - "db barrel export-from lines follow the old file order (connection, trades, pnl, exitState, buyIntents, antiRug, controlState, exitAttempts); the connection opens and the pragmas run before any statement is prepared"
  - "Original external imports keep their form in each fragment (a value import stays a value import), so module loading does not change"
  - "D-37 (operator, option A): source-graph tests treat a split file as its entry module plus the modules only that group imports; applied to envMatrix and envNumberScan in one test-only commit, and under the same ruling to envExampleReadSync's one-hop import follow in a second test-only commit"
  - "src/config/envNumber.ts keeps the file header comment (it describes the surface); src/config/requiredEnv.ts keeps the '--- End Validation ---' marker after validateEnvVars()"
  - "src/chain/index.ts lists the registry export-from line first, so ethers, the logger, the env reader, the allowlists and the templates load in the old order"

patterns-established:
  - "Path probes that name the file declaring a symbol (red-proof find rows, the scripts-static classifier) follow the declaration in a separate chore commit"
  - "A test that finds code by its file uses moduleGroupExporting / moduleGroup, never a bare file name, so a later split leaves it correct"

requirements-completed: [STRUCT-02, STRUCT-03]

coverage:
  - id: D1
    description: "Database module split verbatim into connection.ts and 7 per-table modules; index.ts a barrel of the unchanged 105-name surface"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 801b6f26 (PASS split)"
        status: pass
      - kind: unit
        ref: "vitest --project unit --project integration test/unit/db.test.ts test/unit/db test/integration/dbInit.test.ts (71 passed)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/ordering (16 passed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Schema module split: legacy data upgrade in legacyDataUpgrade.ts, dbSchema.ts keeps version 18 and migrateSchemaSteps"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev e5bf5213 (PASS split)"
        status: pass
      - kind: integration
        ref: "vitest test/integration/dbInit.test.ts test/integration/dbUpgrade.test.ts (16 passed); test/realpath/triage/AUD-DB-006.test.ts (2 passed)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Source-graph helper groups a split file with its private fragments (D-37); envMatrix, envNumberScan and envExampleReadSync pass unchanged before the splits"
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 309c03c4 and --rev 78c71571 (PASS none)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/env/envMatrix.test.ts at 309c03c4 (137 passed, recordings byte-identical)"
        status: pass
      - kind: unit
        ref: "vitest --project unit test/unit/envNumberScan.test.ts (11 passed) and test/unit/envExampleReadSync.test.ts (9 passed) at their commits"
        status: pass
    human_judgment: false
  - id: D4
    description: "Env-spec module split into envSpecs, chainEnvSpecs, envRules, envParse and crossKeyRules behind the unchanged 28-name envNumber.ts surface"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 14f3fc8f (PASS split)"
        status: pass
      - kind: unit
        ref: "vitest envNumber, envNumberScan, envExampleSpecs, envExampleReadSync, configEnvVar (86 passed)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/env/envMatrix.test.ts (137 passed, recordings byte-identical)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Legacy config split: REQUIRED_ENV_VARS, EnvVarSpec and validateEnvVars (with its import-time call) in requiredEnv.ts, imported by legacy.ts before the network check"
    requirement: STRUCT-02
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev a7ed1da8 (PASS split)"
        status: pass
      - kind: unit
        ref: "vitest env tests + test/unit/chainRegistry/antiRugConfig.test.ts + test/unit/mevStrategies/inclusionReconciliationConfig.test.ts (139 passed)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/env/envMatrix.test.ts (137 passed, recordings byte-identical)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Chain registry fully split: registry.ts holds buildChainRegistry and getEnabledChains; index.ts is a 17-line barrel of the unchanged 21-name surface"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 5de0d94f and --rev e22193e2 (PASS split)"
        status: pass
      - kind: unit
        ref: "vitest --project unit test/unit/chainRegistry.test.ts test/unit/chainRegistry test/unit/chainRestart.test.ts test/unit/envNumberScan.test.ts (60 passed); envExampleReadSync (9 passed)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/env/envMatrix.test.ts test/realpath/wsOwner.test.ts (147 passed, recordings byte-identical)"
        status: pass
    human_judgment: false

duration: 36min
completed: 2026-12-16
---

# Phase 27 Plan 07: Foundation Splits (db, schema, env specs, legacy config, chain registry) Summary

**All four oversized foundation files are now split. The database module is `connection.ts` plus 7 per-table modules behind a 105-name barrel. The env-spec module is 5 fragments behind the 28-name `config/envNumber.ts` surface. `REQUIRED_ENV_VARS` sits alone with its validator in `config/requiredEnv.ts`. The chain registry is types, templates, allowlists, context and registry modules behind a 17-line barrel. All 11 plan commits pass the restructure judge, and the env recordings stayed byte-identical through every split. The plan halted once for an operator ruling on how guard tests find split modules. The ruling (D-37, option A) was applied in two test-only commits.**

## Performance

- **Duration:** 36 min in two runs (18 min before the halt, 18 min after the ruling)
- **Started:** 2026-12-16T22:56:22Z (first run); continuation started about 2026-12-16T23:17Z
- **Completed:** 2026-12-16T23:36Z
- **Tasks:** 3 of 3
- **Files:** 20 created, 13 modified (32 files under src/test/scripts across the plan, plus 27-CONTEXT.md)

## Accomplishments

- Task 1 (tracer): `src/infra/db/index.ts` (1051 code lines) became a 101-line barrel over `connection.ts` (90), `trades.ts` (73), `pnl.ts` (141), `exitState.ts` (132), `buyIntents.ts` (241), `antiRug.ts` (141), `controlState.ts` (7) and `exitAttempts.ts` (172). The export surface is unchanged (105 names, the same type-only ones), and `CURRENT_SCHEMA_VERSION` is still 18.
- Task 2: the schema module (512 → 429, plus `legacyDataUpgrade.ts` 87). The env-spec module (932) became `envSpecs.ts` 330, `chainEnvSpecs.ts` 217, `envRules.ts` 65, `envParse.ts` 97, `crossKeyRules.ts` 93, and the `envNumber.ts` surface 148, with the 28-name surface unchanged. The legacy config module (493) became `legacy.ts` 52 and `requiredEnv.ts` 443 (the 2.17 statement blocker that 27-15 replaces).
- Task 3: the chain registry (692) became `index.ts` 17 (a pure barrel), `types.ts` 109, `templates.ts` 227, `allowlists.ts` 134, `context.ts` 23 and `registry.ts` 213. The 21-name surface is unchanged.
- D-37: `test/helpers/sourceGraph.ts` can now see a split file as one module (`moduleGroup`, `moduleGroupExporting`). The env matrix, the parser scan and the env read scan follow it, and none of their assertions or recordings changed.

## Task Commits

| Commit | Subject | Judge |
|---|---|---|
| `801b6f26` | split(27-07): split the database module into the connection and per-table modules | PASS split |
| `73011113` | chore(27-07): follow the db split in path probes | PASS none |
| `e5bf5213` | split(27-07): split the legacy data upgrade out of the schema module | PASS split |
| `5de0d94f` | split(27-07): split the chain types, templates, allowlists and context out of the chain registry | PASS split |
| `9cf74a89` | docs(27-07): halted foundation splits plan summary | PASS none |
| `309c03c4` | test(27-07): group a split file with its private fragments in the source-graph lookup | PASS none |
| `78c71571` | test(27-07): follow named re-exports to the declaring module in the env read scan | PASS none |
| `14f3fc8f` | split(27-07): split the env-spec module into the spec tables, rules, parsers and cross-key rules | PASS split |
| `a7ed1da8` | split(27-07): split the required-key check out of the legacy config module | PASS split |
| `cabe4629` | chore(27-07): follow the required-key split in the red-proof antirug-config rows | PASS none |
| `e22193e2` | split(27-07): split buildChainRegistry and getEnabledChains into the chain registry module | PASS split |

`node scripts/check-restructure-commit.ts --plan 27-07`: 11 commits judged, 0 failed. Every split commit passed `npm run typecheck`, `npm run check:vi-mock`, prettier `--check` and `npm run check:cycles` before it was made. No accessor refactor was needed: 27-PLACEMENT.md section 3 lists no `let` or seam in these files, and D-35 needs none for collections.

Before/after code lines (check-sizes):

| Original (lines) | After |
|---|---|
| `src/infra/db/index.ts` (1051) | index 101, connection 90, trades 73, pnl 141, exitState 132, buyIntents 241, antiRug 141, controlState 7, exitAttempts 172 |
| `src/infra/db/dbSchema.ts` (512) | dbSchema 429 (2.17 blocker `migrateSchemaSteps`, 27-25), legacyDataUpgrade 87 |
| `src/config/envNumber.ts` (932) | envNumber 148, envSpecs 330, chainEnvSpecs 217, envRules 65, envParse 97, crossKeyRules 93 |
| `src/config/legacy.ts` (493) | legacy 52, requiredEnv 443 (2.17 blocker `REQUIRED_ENV_VARS`, 27-15) |
| `src/chain/index.ts` (692) | index 17, types 109, templates 227, allowlists 134, context 23, registry 213 |

Every new module is under 400 code lines except the two named single-statement blockers (`requiredEnv.ts`, `dbSchema.ts`), as the Task 2 acceptance criterion allows.

## Files Created/Modified

- `src/infra/db/connection.ts` and the per-table modules: see the first run's notes (unchanged since the halt). `index.ts` is the barrel.
- `src/config/envSpecs.ts` (EnvNumberSpec, ChainEnvNumberSpec, CHAIN_PREFIXES, ChainPrefix, ENV_NUMBER_SPECS), `chainEnvSpecs.ts` (CHAIN_ENV_NUMBER_SPECS), `envRules.ts` (the non-numeric rule keys and telegram allow mode), `envParse.ts` (EnvNumberError and the readers), `crossKeyRules.ts` (the per-chain and global cross-key rules). All follow 27-PLACEMENT.md 2.6. `envNumber.ts` keeps `assertEnvNumbers` and the preflight problem collection, keeps the module header comment, and re-exports the rest.
- `src/config/requiredEnv.ts`: EnvVarSpec, REQUIRED_ENV_VARS, validateEnvVars and its `validateEnvVars();` call. `legacy.ts` imports it third, after the logger and the env reader, so the order is still the required-key check, then the network check, then `CONFIG`.
- `src/chain/registry.ts`: the 10 statements of 2.9 (the two type re-export lists, the `log` child, the allowlist re-export, VALID_CHAIN_NAMES, assertTemplateDefault, chainText, chainDefaultChecked, buildChainRegistry, getEnabledChains). `index.ts` holds only the header comment and export-from lines.
- `test/helpers/sourceGraph.ts`, `test/realpath/env/envMatrix.test.ts`, `test/unit/envNumberScan.test.ts`, `test/unit/envExampleReadSync.test.ts`: the D-37 changes (see Deviations).
- `scripts/red-proof-conversions.ts`: the three antirug-config rows now target `src/config/requiredEnv.ts`. `--check-manifest` still fails the same 17 pre-existing rows; these three are among them because their find text went stale before this phase.
- `.planning/.../27-CONTEXT.md`: D-37 under the new "Mid-execution rulings" heading.

## Decisions Made

- The barrel and surface export-from lines keep the old load order: db in the old file order, chain with the registry line first, and the legacy config with the required-key import after the logger and env reader.
- Imports in each fragment keep the original import's form, so a value import of `better-sqlite3` or `ethers` used only for types stays a value import.
- Comments move with their statements. Two are placed by hand: the env-spec file header stays on the `envNumber.ts` surface instead of going to `envSpecs.ts` with the first statement, and `// --- End Validation ---` stays after `validateEnvVars();` in `requiredEnv.ts`. Both are relocations; the judge's comment multiset is unchanged.

## Deviations from Plan

### Halt and operator ruling (D-37)

**Found during:** Task 2 (first run). The full evidence is in 27-CONTEXT.md D-37 and in the first run's record (`9cf74a89`). In short: `envMatrix.test.ts` and `envNumberScan.test.ts` find the settings modules and the parser by "the one module that exports NAME" (`sourceGraph.ts` `moduleExporting`, which throws unless exactly one module exports the name). They credit env reads to those files only. The approved splits put a second exporter (the surface re-export) next to the declaring fragment and moved reads into fragments; a legacy-split experiment showed `env/_baseline.json differs ... recorded "DASHBOARD_API_KEY" ..., now "ENABLED_CHAINS"`. 27-PLACEMENT.md section 5 had listed these splits' test impact as specifier-only, so the premise was falsified and the line stopped.

**Ruling:** Operator's answer, verbatim: "A: fix the test helper (Recommended)". The question's wording and its "(Recommended)" label were the orchestrator's.

**Resolution:**
1. `309c03c4` (test only). `moduleGroup(mods, entryFile)`: the entry plus every walked module that at least one group member imports and that no module outside the group imports, found to a fixed point (R-FRAGMENT lets fragments import each other). A module any other module imports is never folded in, and neither is a module nothing imports. `moduleGroupExporting(mods, name)`: the one group that holds every module exporting the name. envMatrix uses the groups for the three settings modules (read attribution, AST inventory) and for the parser-frame skip, and checks the groups are disjoint where it used to check three distinct files. envNumberScan uses the parser group for the rule (b) exemption and reads each spec table from the member that declares it; `parserFile` is the entry, `src/config/envNumber.ts`, so `/envNumber\.ts$/` holds as written. No assertion, expected value or recording changed. **At this commit, before any further split, both tests passed unchanged: envMatrix 137/137 with the recordings byte-identical, envNumberScan 11/11.** At HEAD the groups were `CONFIG` → legacy.ts alone, `canSnipe` → riskManager.ts alone, `ENV_NUMBER_SPECS` → envNumber.ts alone, and `buildChainRegistry` → chain/index.ts plus the four chain fragments from `5de0d94f`. With the chain fragments in the group, the literal `PRIVATE_KEY` read in `chain/context.ts` is inventoried under the registry label again, as it was before `5de0d94f`. The variable list and every recording stayed the same.
2. **A third test with the same cause.** The plan's named checks, run after the env-spec split, failed `test/unit/envExampleReadSync.test.ts` with `src/config/envParse.ts:102 readChainEnvSetting: process.env[key]` unresolved. Its read scan resolved a helper's key parameter through call sites, but it followed an import only one hop. A caller importing `readChainEnvSetting` from the `config/envNumber.ts` surface reached a module that only re-exports it. This is the same surface-plus-fragments identity problem D-37 rules on, so it was handled under that ruling. The split was set aside (files parked in scratch, `src/config/envNumber.ts` restored), and `78c71571` (test only) made `declOf` follow named `export { x } from` lines to the declaring module, bounded by `MAX_DEPTH`. The test passed unchanged at that commit (9/9), and no assertion or `UNRESOLVED_READS` entry changed. The split was then restored and committed. This went one test beyond the ruling's letter ("the two tests"), so it is recorded in D-37 for the operator to see.
3. The three splits followed as placed. After each one, envMatrix (137 passed, `git status` clean on `test/realpath/recordings`) and envNumberScan (11 passed) were run. No recording differed.

### Path-text follow-ups (planned)

- `cabe4629`: the red-proof antirug-config rows now point at `requiredEnv.ts`. The greps of test/ and scripts/ for the old module names (path text, folder-only paths, any case) found nothing else to fix. `preflightKeys.test.ts`'s forbidden-load list names `src/config/legacy.ts` and `src/chain/index.ts`. It is still complete, because `requiredEnv.ts` and `registry.ts` load only through those files (R-FRAGMENT).

**Total deviations:** 1 halt resolved by the operator ruling (D-37); 2 test-only commits under it (1 beyond the two named tests, same cause). **Impact:** no src/ behavior change; every split is verbatim by the judge's multisets; the env recordings are byte-identical.

## Issues Encountered

- `scripts/red-proof-bot-wiring.ts` `ALWAYS_HASHED` still names `src/infra/db/index.ts`. It is left as is: the path still exists as the db surface, and the same proof's `git status --porcelain -- src` check covers the fragment files.
- The tests asserting that a script never loads the db module (`dbUpgrade.test.ts:244`, `AUD-DB-026.test.ts:136/156`, `preflightKeys.test.ts:172`) still name the surfaces. They stay complete because fragments are reached only through their surface (R-FRAGMENT).
- Comments in tests and scripts that name old paths (`src/utils/envNumber.ts`, `src/config.ts`, `src/chainRegistry.ts`) are left unchanged as history.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- 27-07 is complete. The two modules still over 400 code lines are the planned single-statement blockers: `config/requiredEnv.ts` (27-15) and `infra/db/dbSchema.ts` (27-25).
- 27-14's dependency-cruiser R-FRAGMENT rule can use the fragment sets now on disk: config (envSpecs, chainEnvSpecs, envRules, envParse, crossKeyRules → envNumber.ts; requiredEnv → legacy.ts), chain (types, templates, allowlists, context, registry → index.ts) and db.
- Later splits (27-08 onward) can find split modules in tests with `moduleGroupExporting` instead of tripping the one-exporter lookup.

## Self-Check: PASSED

- All 20 created files exist. All 11 plan commits (`801b6f26`, `73011113`, `e5bf5213`, `5de0d94f`, `9cf74a89`, `309c03c4`, `78c71571`, `14f3fc8f`, `a7ed1da8`, `cabe4629`, `e22193e2`) are ancestors of HEAD.
- `node scripts/check-restructure-commit.ts --plan 27-07`: 11 judged, 0 failed. `CURRENT_SCHEMA_VERSION = 18` is unchanged. typecheck and check:vi-mock pass at `e22193e2`. red-proof `--check-manifest` fails the same 17 rows as before.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
