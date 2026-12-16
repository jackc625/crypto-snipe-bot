---
phase: 27-domain-restructure-runtime-seams
plan: 07
subsystem: database, config, chain (restructure splits)
tags: [restructure, split, sqlite, better-sqlite3, chain-registry, verbatim-extraction]
status: halted

requires:
  - phase: 27-06
    provides: every infra and foundation file at its approved path (src/infra/db/, src/config/, src/chain/index.ts)
provides:
  - src/infra/db/ split into connection + 7 per-table modules behind an unchanged 105-name barrel
  - src/infra/db/legacyDataUpgrade.ts split out of the schema module
  - src/chain/ types, templates, allowlists and context modules (registry step pending)
affects: [27-08, 27-15, 27-25, 27-22 wave gate]

actuals:
  tokens: 64600
  tasks: 1
  commits: 4
plan_head_before: 1d09770076c0dff82d17da99e65bce9f9d7b0c79
plan_head_after: 5de0d94ff4292c89db3dbe448235b82e746d89c9

tech-stack:
  added: []
  patterns:
    - "Split by verbatim extraction with a scratch helper: statements by start line from 27-PLACEMENT.md section 2, imports derived from the type checker, `export` added only where needed, prettier after"
    - "A split file's surface keeps its old export set exactly (checked by name and type-ness before each commit)"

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
    - src/chain/types.ts
    - src/chain/templates.ts
    - src/chain/allowlists.ts
    - src/chain/context.ts
  modified:
    - src/infra/db/index.ts
    - src/infra/db/dbSchema.ts
    - src/chain/index.ts
    - scripts/red-proof-conversions.ts
    - test/realpath/triage/fixtures/scriptsStatic.ts
    - test/realpath/triage/AUD-SCRIPTS-002.test.ts

key-decisions:
  - "db barrel export-from lines follow the old file order (connection, trades, pnl, exitState, buyIntents, antiRug, controlState, exitAttempts); the connection opens and the pragmas run before any statement is prepared"
  - "Original external imports keep their form in each fragment (a value import stays a value import), so module loading does not change"
  - "Chain split taken as far as the env matrix allows: types > allowlists > templates > context; buildChainRegistry stays in src/chain/index.ts until the env-harness ruling"
  - "Halted before the env-spec, legacy config and final chain-registry splits: placed as approved, they change what two guard tests see (envMatrix.test.ts, envNumberScan.test.ts), a falsified D-27 test-impact premise (operator rule 5)"

patterns-established:
  - "Path probes that name the file declaring a symbol (red-proof find rows, the scripts-static classifier) follow the declaration in a separate chore commit"

requirements-completed: []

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
    description: "Chain registry partly split (types, templates, allowlists, context); 21-name surface unchanged; env recordings byte-identical"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --rev 5de0d94f (PASS split)"
        status: pass
      - kind: unit
        ref: "vitest --project unit test/unit/chainRegistry.test.ts test/unit/chainRegistry test/unit/chainRestart.test.ts (49 passed)"
        status: pass
      - kind: integration
        ref: "vitest --project realpath test/realpath/env/envMatrix.test.ts test/realpath/wsOwner.test.ts (147 passed)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Env-spec split, legacy config split and the final chain-registry step: not done, halted for an operator ruling"
    verification: []
    human_judgment: true
    rationale: "The splits as approved change what envMatrix.test.ts and envNumberScan.test.ts see; the fix is a guard-test change the operator must rule on"

duration: 18min
completed: 2026-12-16
---

# Phase 27 Plan 07: Foundation Splits (db, schema, chain leaves) Summary

**The database module is now src/infra/db/connection.ts plus 7 per-table modules behind an unchanged 105-name barrel. The schema module's legacy upgrade moved to legacyDataUpgrade.ts, and the chain types, templates, allowlists and context are their own modules. All 4 commits pass the restructure judge. The plan is halted before the env-spec, legacy config and final chain-registry splits: two env guard tests find modules by file, and the approved test impact did not foresee that.**

## Performance

- **Duration:** 18 min
- **Started:** 2026-12-16T22:56:22Z
- **Completed:** 2026-12-16T23:14:41Z
- **Tasks:** Task 1 complete; Task 2 partial (schema split done; env-spec and legacy config splits halted); Task 3 partial (4 of 5 chain modules; registry step halted)
- **Files:** 13 created, 6 modified

## Accomplishments

- Task 1 (tracer): `src/infra/db/index.ts` (1051 code lines) became a 101-line barrel over `connection.ts` (90), `trades.ts` (73), `pnl.ts` (141), `exitState.ts` (132), `buyIntents.ts` (241), `antiRug.ts` (141), `controlState.ts` (7) and `exitAttempts.ts` (172). The export surface is unchanged (105 names, the same type-only ones). The judge passed it, the 71 db unit/integration tests and the 16 realpath ordering tests passed, and `CURRENT_SCHEMA_VERSION` is still 18.
- Task 2 (partial): `src/infra/db/dbSchema.ts` (512) → 429 (still over 400 because of `migrateSchemaSteps`, the named 2.17 blocker that 27-25 breaks up), plus `legacyDataUpgrade.ts` (87). The surface is unchanged, and dbInit, dbUpgrade and AUD-DB-006 passed.
- Task 3 (partial): `src/chain/index.ts` (692) → 228, plus `types.ts` (109), `templates.ts` (227), `allowlists.ts` (134) and `context.ts` (23). The 21-name surface is unchanged, `check:cycles` is clean, and the chain unit tests, the env matrix (recordings byte-identical) and wsOwner passed.

## Task Commits

| Commit | Subject | Judge |
|---|---|---|
| `801b6f26` | split(27-07): split the database module into the connection and per-table modules | PASS split |
| `73011113` | chore(27-07): follow the db split in path probes | PASS none |
| `e5bf5213` | split(27-07): split the legacy data upgrade out of the schema module | PASS split |
| `5de0d94f` | split(27-07): split the chain types, templates, allowlists and context out of the chain registry | PASS split |

`node scripts/check-restructure-commit.ts --plan 27-07`: 4 commits judged, 0 failed. Every split commit passed `npm run typecheck`, `npm run check:vi-mock` and prettier `--check` before it was made. No accessor refactor was needed: 27-PLACEMENT.md section 3 lists no `let` or seam in these files, and D-35 needs none for collections.

Before/after code lines (check-sizes):

| Original (lines) | After |
|---|---|
| `src/infra/db/index.ts` (1051) | index 101, connection 90, trades 73, pnl 141, exitState 132, buyIntents 241, antiRug 141, controlState 7, exitAttempts 172 |
| `src/infra/db/dbSchema.ts` (512) | dbSchema 429 (2.17 blocker, 27-25), legacyDataUpgrade 87 |
| `src/chain/index.ts` (692) | index 228, types 109, templates 227, allowlists 134, context 23 |
| `src/config/envNumber.ts` (932) | not split (halted) |
| `src/config/legacy.ts` (493) | not split (halted) |

## Files Created/Modified

- `src/infra/db/connection.ts`: the Vitest test-database branch, `openGuardedDb`, the three pragmas and the fresh-test-database migrate, in today's order. It also holds `closeDb`, `getDbFilePath`, `forceWalCheckpoint`, the owner claim and `runInTransaction`.
- `src/infra/db/{trades,pnl,exitState,buyIntents,antiRug,controlState,exitAttempts}.ts`: the prepared statements and functions, as section 2.5 lists them. Each imports `db` from `connection.ts`.
- `src/infra/db/index.ts`: the barrel. The old export list's comments sit beside their names.
- `src/infra/db/legacyDataUpgrade.ts`; `src/infra/db/dbSchema.ts` re-exports the 5 moved names.
- `src/chain/{types,templates,allowlists,context}.ts`; `src/chain/index.ts` keeps the registry statements and re-exports the rest.
- `scripts/red-proof-conversions.ts`: the row `resume-query-includes-unbaselined` now targets `src/infra/db/trades.ts`. `--check-manifest` still fails the same 17 pre-existing rows.
- `test/realpath/triage/fixtures/scriptsStatic.ts` (`DB_FILE`) and the `AUD-SCRIPTS-002.test.ts` stub path and import now point at `src/infra/db/controlState.ts`, where `getPauseState` is declared (the classifier resolves aliases to the declaring file). AUD-SCRIPTS-002 passes (2/2).

## Decisions Made

- The barrel's export-from lines follow the old file order. The fragments' prepared statements are created in a slightly different order across tables; `prepare` writes nothing (27-PLACEMENT.md 2.18).
- Imports in each fragment keep the original import's form, so a value import of `better-sqlite3` or `ethers` used only for types stays a value import. Nothing loads differently.
- Comments that sat before a statement moved with it (section dividers included). The `export { ... }` list's comments moved into the matching export-from lines.

## Deviations from Plan

### Halted: three splits change what two guard tests see (falsified premise, operator rule 5)

**Found during:** Task 2 (the legacy config split, run in the working tree and then discarded) and the planning of Task 3's last step.

**What fails, with evidence:**

1. **`test/realpath/env/envMatrix.test.ts`** (the env recording generator) works out which settings module read each variable from the file of the reading stack frame. `readerOf` skips frames in the single parser file (`if (file === parserPath) continue;`, line 233), then returns `byPath.get(file) ?? null` (line 234), where `byPath` holds exactly three files. It finds those three files with `moduleExporting`, which throws unless exactly one module exports the name (`test/helpers/sourceGraph.ts:159`). `exportedNames` also counts `export { X } from` lists (`sourceGraph.ts:78`).
   - **Legacy config split (measured).** With `REQUIRED_ENV_VARS` and `validateEnvVars` in `src/config/requiredEnv.ts`, the run fails: `compareRecording: env/_baseline.json differs ... first difference at line 91: recorded "DASHBOARD_API_KEY": "TEST-SENTINEL", now "ENABLED_CHAINS"`. `validateEnvVars` is the only place `DASHBOARD_API_KEY` and the four `TELEGRAM_*` required keys are read, and a frame in `requiredEnv.ts` gets no label. The bot does the same thing as before; only the harness's attribution changed. The experiment was discarded (`git checkout -- src/config/legacy.ts`, the new file removed), so the tree is clean.
   - **Env-spec split.** `ENV_NUMBER_SPECS` would be exported by `config/envSpecs.ts` and re-exported by the `config/envNumber.ts` surface, so `moduleExporting(mods, 'ENV_NUMBER_SPECS')` (line 190) throws. The parser's reads also move to `envParse.ts` and `crossKeyRules.ts`, which are no longer the one `parserPath`.
   - **Final chain step.** `buildChainRegistry` would be exported by `chain/registry.ts` and re-exported by `chain/index.ts`, so `moduleExporting(mods, 'buildChainRegistry')` (line 183) throws.
2. **`test/unit/envNumberScan.test.ts`** (AC-31, CAP-06). It looks up the parser with `moduleExporting(mods, 'ENV_NUMBER_SPECS')` (line 191) and reads `CHAIN_ENV_NUMBER_SPECS` from the parser's own source text (line 193). It exempts only that one file from rule (b) and asserts `expect(inv.parserFile).toMatch(/envNumber\.ts$/)` (line 238). After the approved split (the tables in `envSpecs.ts` and `chainEnvSpecs.ts`, the readers in `envParse.ts`), the lookup throws, and once that is fixed the table read and the exemption no longer match the code.

27-PLACEMENT.md section 5 (approved as D-27) lists the test impact of these splits as specifier-only. These two source-graph tests are not on that list. Making the splits pass means changing how the two guard tests identify modules. That is outside NAC-1 for a split commit and is the operator's call, so the line was stopped here and no test was edited for it.

**Options (for the operator):**

- **A. (Recommended) One test-only `test(27-07):` commit before the remaining three splits.** `test/helpers/sourceGraph.ts` learns that a split file is its surface plus its private fragments, meaning the modules that only the surface and its sibling fragments import (the approved R-FRAGMENT rule). envMatrix uses that group for the three settings modules (read attribution, AST inventory) and for the parser-frame skip. envNumberScan uses it for the parser's rule (b) exemption and reads each spec table from the fragment that declares it. No assertion, expected value or recording changes. `parserFile` stays `src/config/envNumber.ts`, the surface, so the `/envNumber\.ts$/` assertion holds as written. Proof: both tests pass unchanged at that commit, then the env-spec, legacy config and `chain/registry.ts` splits follow as placed, each with byte-identical recordings. Cost: about 25 s per env-matrix run and a few seconds for envNumberScan, per split commit.
- **B. Leave the three splits to after 27-15 reworks the env harness** (RESEARCH Pitfall 9: the key list comes from the schema). 27-07 closes with what is committed. `config/envNumber.ts` (932) and `config/legacy.ts` (493) stay over 400 until then, which is allowed until the decomposition-wave gate (D-01). This needs a plan change.

**Total deviations:** 1 halt (falsified premise). Path-probe follow-ups were planned work (lessons from 27-05/27-06) in their own chore commit.

## Issues Encountered

- `scripts/red-proof-bot-wiring.ts` `ALWAYS_HASHED` still names `src/infra/db/index.ts`. It is left as is: the path still exists as the db surface, and the same proof's `git status --porcelain -- src` check already covers the new fragment files.
- The tests asserting that a script never loads the db module (`dbUpgrade.test.ts:244`, `AUD-DB-026.test.ts:136/156`, `preflightKeys.test.ts:172`) still name `src/infra/db/index.ts`. They stay complete because the fragments are reached only through that surface (R-FRAGMENT).

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- 27-07 is halted, not complete: the env-spec split, the legacy config split and `src/chain/registry.ts` wait for the operator's choice between A and B above.
- Everything committed is final under either option. The db, schema and chain-leaf splits need no rework.

## Self-Check: PASSED

- All 13 created files exist; commits `801b6f26`, `73011113`, `e5bf5213`, `5de0d94f` are ancestors of HEAD.
- `node scripts/check-restructure-commit.ts --plan 27-07`: 4 judged, 0 failed. `CURRENT_SCHEMA_VERSION = 18` is unchanged. red-proof `--check-manifest` fails the same 17 rows as before.

---
*Phase: 27-domain-restructure-runtime-seams*
*Halted: 2026-12-16*
