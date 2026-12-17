---
phase: 27-domain-restructure-runtime-seams
plan: 15
subsystem: config
tags: [zod, config-schema, env, qual-04, struct-02, nac-7, nac-8]

requires:
  - phase: 27-14
    provides: final 13-domain layout, config/ env-number modules, 39 blocking dependency rules (W2 gate)
provides:
  - "src/config/schema.ts: ENV_SCHEMA (one zod 4.6.7 object: 167 settings plus the rule and cross-key checks), SCHEMA_ENTRIES (the env list), settingField"
  - "src/config/schema/*.ts: 13 parts (base, fields, rules, runtime, risk, dashboard, ops, buy, exit, mev, chain, telegram, core, antiRug), each far under 400 code lines"
  - "src/config/errors.ts: shared builders for every EnvNumberError, EnvRuleError, rule-problem and cross-key text"
  - "REQUIRED_SETTINGS (envNumber surface) replacing the 424-line REQUIRED_ENV_VARS array"
affects: [27-16, 27-17, 27-19, 27-22]

actuals:
  tokens: 73595
  tasks: 3
  commits: 8
plan_head_before: 64e454ffbc20fc0a4646476e48017f564d609e07
plan_head_after: dd2941aa5c142e514d665a757e8894ad7c97b462

tech-stack:
  added: [zod 4.6.7 (exact, dependencies)]
  patterns:
    - "Schema part = spec literal passed to a field builder (numberFields / chainNumberFields / ruleFields / stringFields); metadata in a zod registry (ENV_FIELDS); tables derived from SCHEMA_ENTRIES"
    - "Blank handling per field: z.preprocess(blankToUndefined, ...), never zod number coercion"
    - "Multi-key rules defined once as predicate + builder (schema/rules.ts); per-call readers and the whole-schema parse both call them"
    - "Schema-level checks via refine `when`: skipped when one of the check's keys has its own issue; field issues continuable (no abort)"

key-files:
  created:
    - src/config/schema.ts
    - src/config/errors.ts
    - src/config/schema/base.ts
    - src/config/schema/fields.ts
    - src/config/schema/rules.ts
    - src/config/schema/runtime.ts
    - src/config/schema/risk.ts
    - src/config/schema/dashboard.ts
    - src/config/schema/ops.ts
    - src/config/schema/buy.ts
    - src/config/schema/exit.ts
    - src/config/schema/mev.ts
    - src/config/schema/chain.ts
    - src/config/schema/telegram.ts
    - src/config/schema/core.ts
    - src/config/schema/antiRug.ts
    - test/unit/config/schemaParity.test.ts
    - test/unit/config/fixtures/envSpecs.today.json
  modified:
    - package.json
    - package-lock.json
    - src/config/envParse.ts
    - src/config/envSpecs.ts
    - src/config/chainEnvSpecs.ts
    - src/config/envRules.ts
    - src/config/crossKeyRules.ts
    - src/config/envNumber.ts
    - src/config/legacy.ts
    - src/config/requiredEnv.ts
    - test/unit/envNumber.test.ts
    - test/unit/envNumberScan.test.ts
    - test/unit/rails/envSentinel.test.ts
    - test/unit/envExampleSpecs.test.ts
    - test/unit/envExampleReadSync.test.ts
    - test/unit/chainRegistry/antiRugConfig.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "Spec data stays as literals in the schema parts (verbatim, comments kept) and is handed to field builders that register it in a zod registry; ENV_NUMBER_SPECS, CHAIN_ENV_NUMBER_SPECS, ENV_RULE_KEYS and REQUIRED_SETTINGS are derived from SCHEMA_ENTRIES, so each setting is defined once"
  - "Today's key order is kept in the merged schema (the boot throws the first bad key; the preflight lists in order): exit.ts has a separate EXIT_WATCHDOG_NUMBERS export because WATCHDOG_BUDGET_MS sits between the buy and MEV keys"
  - "NAC-8 in the builders: a secret-named key's refusal says 'set, value not shown' and EnvNumberError.value is 'set'; no shipped numeric or rule key is secret-named, so no recorded text changes"
  - "Field issues are continuable (no abort): probed that an aborted field issue makes zod skip every object-level check, even one whose `when` says run"
  - "The schema-level gas-ceiling check converts the parsed number to wei via toFixed(9) (exact for at most 9 decimals and 6 whole digits); the per-call CROSS_KEY_RULES path keeps the operator's text (unchanged)"
  - "validateEnvVars keeps today's presence test (unset or empty is missing; whitespace-only passes); AC-29 whitespace-means-default for every key is 27-17's OD-63 behavior commit"
  - "requiredEnv.ts reads REQUIRED_SETTINGS through the envNumber surface, not schema.ts directly, so the parser group (D-37) the AST tests and the env matrix rely on keeps every schema module"

patterns-established:
  - "Schema part: `export const X_NUMBERS = numberFields({ KEY: { ...spec } })` / `stringFields({ KEY: { required, type, description } })`"
  - "AST tests read a schema-derived table's keys from the parts' field-builder literals (envNumberScan, envSentinel, envExampleReadSync SCHEMA_READS, antiRugConfig)"

requirements-completed: [QUAL-04, STRUCT-02]

coverage:
  - id: D1
    description: "zod 4.6.7 pinned exactly (no caret) in dependencies, lockfile committed"
    requirement: QUAL-04
    verification:
      - kind: other
        ref: "node -e \"const p=require('./package.json'); if(p.dependencies.zod!=='4.6.7') process.exit(1)\""
        status: pass
    human_judgment: false
  - id: D2
    description: "One zod schema lists every setting (34 global numeric, 84 per-chain, 1 rule, 48 text) with today's spec values, defaults, ranges, per-chain defaults, required flags and descriptions (NAC-7)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#ENV_NUMBER_SPECS holds today’s keys, in today’s order, each with today’s spec values"
        status: pass
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#the parity cases cover every key of both spec tables (34 global keys, 21 suffixes x 4 prefixes)"
        status: pass
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#every key the required-key list named is a schema setting"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every numeric key parses exactly as before (unset, '', whitespace, min, max, one step outside each, malformed, decimals) with today's refusal text from the shared builders; rule and cross-key problems match today's through every API and the whole-schema parse (D-06, D-19)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts (173 tests)"
        status: pass
      - kind: unit
        ref: "test/unit/envNumber.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/envExampleSpecs.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "REQUIRED_ENV_VARS replaced by schema parts; the boot checks the same 8 required keys in the same order with the same message and exit"
    requirement: STRUCT-02
    verification:
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#the boot checks exactly today’s required keys, in today’s order, each with today’s description"
        status: pass
      - kind: unit
        ref: "test/unit/chainRegistry/antiRugConfig.test.ts#Test 20: Every new ANTIRUG entry in REQUIRED_ENV_VARS has required: false"
        status: pass
      - kind: other
        ref: "! git grep -nE \"const REQUIRED_ENV_VARS\\b\" -- src"
        status: pass
    human_judgment: false
  - id: D5
    description: ".env.example sync tests take their key list from the merged schema"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/envExampleSpecs.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/envExampleReadSync.test.ts"
        status: pass
    human_judgment: false
  - id: D6
    description: "No refusal of a secret key prints its value; reportInput stays off (NAC-8, T-27-29)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#a malformed value of a secret text key (private key, API key, RPC URL, Telegram credential) is refused naming the key, never the value (NAC-8)"
        status: pass
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#no refusal of a secret-named key carries its value (NAC-8, T-27-29)"
        status: pass
      - kind: integration
        ref: "test/realpath/secretRedaction.test.ts"
        status: pass
    human_judgment: false
  - id: D7
    description: "Env recordings equal after every src commit of this plan (AC-32, NAC-7)"
    requirement: QUAL-04
    verification:
      - kind: integration
        ref: "test/realpath/env/envMatrix.test.ts (137/137 at a88ba07e, 67bd72f5, d49c9462, 9d55f2cb, dd2941aa)"
        status: pass
      - kind: other
        ref: "git log --name-only --format= --grep=\"(27-15)\" -- test/realpath/recordings/env (prints nothing)"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 15: Typed Config Schema on zod 4.6.7 Summary

**One zod 4.6.7 config schema (`ENV_SCHEMA`, 167 settings across 13 parts) now defines every bot setting, with today's values and today's refusal text from shared builders. The rule key and the cross-key rules are schema checks, the 424-line REQUIRED_ENV_VARS array is gone, and the env recordings are unchanged.**

## Performance

- **Duration:** 35 min
- **Started:** 2026-12-17T06:28:02Z
- **Completed:** 2026-12-17T07:03:13Z
- **Tasks:** 3 (Task 1 tracer, Task 2 in three slices, Task 3)
- **Commits:** 8 (measured, `git rev-list --count 64e454ff..HEAD`)
- **Files modified:** 35

## Accomplishments

- zod 4.6.7 is an exact runtime dependency (D-07). `ENV_SCHEMA` merges 13 parts in today's key order: 34 global numeric, 84 per-chain (21 suffixes × 4 prefixes), 1 rule and 48 text settings. Each part takes its spec literal verbatim, comments included (NAC-7).
- Blank handling is explicit per field (D-19): `z.preprocess(blankToUndefined, …)`, never zod number coercion. Today's strict parse is kept. Each refusal is one continuable issue whose text comes from `src/config/errors.ts` (D-06).
- `readEnvNumber`, `readOptionalEnvNumber`, `readChainEnvSetting` and `envRuleProblems` parse through the schema's own field for shipped keys. Their signatures, per-call parsing and env reads are unchanged.
- Each multi-key rule is now one predicate with its builder text, in `schema/rules.ts`: the gas ceiling, the watchdog budget, stale thresholds, the trailing range and the backfill ceiling. The per-call APIs and the whole-schema parse both call them. A whole-schema parse lists exactly `collectEnvProblems`' errors, in the same words and order.
- The REQUIRED_ENV_VARS array is replaced (STRUCT-02). `validateEnvVars` reads `REQUIRED_SETTINGS` (today's 8 keys, order and descriptions, the same presence test). `.env.example` sync, envExampleReadSync and antiRugConfig 19/21 take their keys from the schema.
- NAC-8: a secret-named key's refusal never prints its value, and zod issues carry no input (`reportInput` off).

## Parity key counts and env matrix per commit

| Commit | What | Parity (schemaParity) | Env matrix |
|--------|------|-----------------------|------------|
| `0c41886b` chore | zod 4.6.7 exact | n/a | not run (install only) |
| `a88ba07e` refactor | tracer RPC_TIMEOUT_MS, builders | tracer 12 cases × 2 + NAC-8 | 137/137 equal |
| `c581e3b5` test | AST table readers accept schema form | n/a | not run (test-only, src unchanged) |
| `67bd72f5` refactor | 34 global numeric keys | 34 keys × 10-11 cases, schema + reader | 137/137 equal |
| `d49c9462` refactor | 84 per-chain keys | 84 keys (value, text, refusal); count 34 + 21×4 | 137/137 equal |
| `9d55f2cb` refactor | rule key + cross-key checks | 1 rule key, 7 rule cases, 15 cross-key cases through 5 APIs + whole-schema parse | 137/137 equal |
| `fe14cd8e` test | envExampleReadSync schema key source | n/a | not run (test-only, src unchanged) |
| `dd2941aa` refactor | required-key list → schema parts | 120 listed keys, 48 text keys, 8 required, NAC-8 | 137/137 equal (+ secretRedaction 6/6) |

No file under `test/realpath/recordings/env/` changed in any 27-15 commit.

## RED evidence (tests written first)

tdd_mode is off and this is an `execute` plan, so no classifier gate ran. Each slice's parity tests were written and run before the implementation:
- Task 1: the run failed at load because `src/config/schema.ts` did not exist yet (the planned "fails until the schema field exists"; tdd.md would class a module-load failure as INVALID_RED if the gate were on).
- Task 2 global: 33/34 keys failed with "is not a field of ENV_SCHEMA". The tracer key passed, which also shows the frozen oracle matches the schema.
- Task 2 per-chain: exactly 84 failed ("not a field").
- Task 2 rules/cross-key: 13 failed, all on the whole-schema assertions. The per-call APIs already matched the frozen fixture.
- Task 3: 3 failed on assertions (REQUIRED_SETTINGS undefined, 41 listed keys missing, secret fields missing).

## Task Commits

1. **Task 1 (tracer): zod, builders, RPC_TIMEOUT_MS on the schema.** `0c41886b` (chore), `a88ba07e` (refactor)
2. **Task 2: every numeric spec, rule key and cross-key rule.** `c581e3b5` (test), `67bd72f5`, `d49c9462`, `9d55f2cb` (refactor), `fe14cd8e` (test)
3. **Task 3: required-key list as schema parts; boot check and sync from the schema.** `dd2941aa` (refactor)

## Decisions Made

See the `key-decisions` frontmatter. In short:
- Spec literals live in the parts and are derived from `SCHEMA_ENTRIES`, so each setting is defined once.
- Today's order is kept; `EXIT_WATCHDOG_NUMBERS` is a separate export so `WATCHDOG_BUDGET_MS` keeps its slot between the buy and MEV keys.
- NAC-8 masking lives in the builders.
- Field issues are continuable, because an aborted field issue makes zod skip every object-level check (probed).
- The schema-level gas check computes exact wei via `toFixed(9)`; the per-call path keeps the operator's text.
- Today's presence test is kept; AC-29 whitespace handling for every key belongs to 27-17.
- requiredEnv reads through the envNumber surface so the D-37 parser group holds every schema module.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] envNumber.test.ts fixture keys collided with the secret-name rule**
- **Found during:** Task 1
- **Issue:** The fixture keys INT_KEY, NUM_KEY, POS_KEY and OPT_KEY end in `_KEY`, so `isSecretSettingName` classes them as secret. The plan's NAC-8 masking then hid their values, and 15 tests that expect the value in the text failed. No shipped numeric or rule key is secret-named (probed), so no recording is affected.
- **Fix:** Renamed them `*_SETTING`. The diff is renames only (verified by word-diff); no assertion changed.
- **Files modified:** test/unit/envNumber.test.ts
- **Committed in:** a88ba07e

**2. [Rule 3 - Blocking] AST tests read the spec tables as object literals**
- **Found during:** Task 2 planning (the D-37 class of test fix)
- **Issue:** envNumberScan and the rails envSentinel scrub-coverage check read ENV_NUMBER_SPECS and CHAIN_ENV_NUMBER_SPECS as literals. Once the tables are derived from the schema, they would fail.
- **Fix:** A test-only commit, made first and green on the literal tables. A derived table's keys are now read from the spec literals the parser group passes to `numberFields` / `chainNumberFields`. Still source-text only, no assertion change.
- **Committed in:** c581e3b5

**3. [Rule 1 - Bug, test tooling] envExampleReadSync red from 67bd72f5 until fe14cd8e**
- **Found during:** Task 2's rule slice (I ran it when the rule table became derived)
- **Issue:** The test was not in Task 2's named list (the plan scheduled its change for Task 3), so the global-numeric commit left it red. Seven config-reader reads became unresolved and 117 keys were reported unread. Commits 67bd72f5, d49c9462 and 9d55f2cb carry that red test. History was not rewritten.
- **Fix:** SCHEMA_READS. Those reads resolve to the keys of the schema parts' field-builder literals, per-chain suffixes over the prefixes, and for validateEnvVars only the `required: true` text keys (added in dd2941aa). A fixture case shows it can fail. The real-file assertions are unchanged.
- **Committed in:** fe14cd8e (and dd2941aa for the presence-check entry)

**4. [Rule 3 - Blocking] antiRugConfig Tests 19/21 read the REQUIRED_ENV_VARS literal**
- **Found during:** Task 3
- **Issue:** Tests 19 and 21 find the one REQUIRED_ENV_VARS declaration by AST, and Task 3 removes it. The file is not in the plan's list.
- **Fix:** They now find the one env-list declaration (SCHEMA_ENTRIES) and read every field-builder literal, with chain suffixes expanded. Titles and assertions are unchanged; Test 20 (the behavior test) is untouched.
- **Committed in:** dd2941aa

**5. [Scope order] Telegram text keys landed in Task 2, not Task 3**
- The schema-level requiredWhen check for TELEGRAM_ALLOW_MODE needs TELEGRAM_API_ID, TELEGRAM_API_HASH and TELEGRAM_SESSION in the parsed object. So the whole Telegram area, its 7 text keys included (verbatim from the list), went into schema/telegram.ts in 9d55f2cb.

**6. [Rule 2 - NAC-8] A key-only refusal for a non-text value of a text setting**
- `envTextMessage(key)` = "`KEY` is not valid: expected text". `.env` only ever holds text, so only a caller passing its own object can reach it. It is new text no recording holds; it implements the plan's "refuses naming the key and not the value" for text secrets.

**7. Dropped dead data.** REQUIRED_ENV_VARS repeated descriptions for its 72 numeric entries. Nothing read them (none were required), so the schema keeps the numeric specs' own descriptions.

**8. Internal signature.** `EnvNumberError`'s constructor is now `(key, value, message)`, built from the zod issue's builder text. Only src/config constructs it. Its name, code and fields are unchanged, except that `.value` is 'set' for a secret-named key (NAC-8).

---

**Total deviations:** 8 recorded: 4 test-source fixes (1 Rule 1 test-tooling, 3 Rule 3), 1 Rule 2 NAC-8 addition, 1 scope-order change, 1 dead-data drop, 1 internal signature change.
**Impact on plan:** No change to behavior or recordings. One test (envExampleReadSync) was red across three intermediate commits, now fixed.

## Issues Encountered

- **npm audit: 1 critical (cross-spawn 7.0.6 under eslint, dev-only).** It predates this plan: HEAD's lockfile held it, and the zod install changed only the zod entry. Logged to deferred-items.md, not fixed (scope boundary, D-07 approval covers zod only).
- **zod abort behaviour (anomaly, diagnosed):** the first object-level probe showed an unrelated check not running. Cause: `abort: true` on a field refine stops all later object checks regardless of `when`. Resolved by continuable field issues and re-probed.
- **Red-proof manifest:** `--check-manifest` reports the same 16 pre-existing failing rows before and after Task 3. The 3 `antirug-config` rows now have no target text at all; logged to deferred-items.md for Phase 29 HYG-03.
- **Stale comment outside scope:** src/api/middleware/auth.ts:48 still says "REQUIRED_ENV_VARS in config.ts" in a comment. It is outside src/config, which this plan leaves alone; 27-16 touches that module's env read.
- **Behavior kept for 27-17:** a whitespace-only required key still passes the boot presence check (`!process.env[name]`). AC-29 (whitespace means the default for every schema key) is 27-17's OD-63 behavior work, so it is not a finding here.

## Checks at the end of the plan

- `npm run format:check`: clean. `npm run knip`: clean. `test/unit/domainLayout.test.ts`: 4/4 (AC-1 to AC-3, no duplicate function bodies).
- `node scripts/check-sizes.ts --print`: the largest schema file is chain.ts at 217 code lines, and requiredEnv.ts is no longer over 400.
- `npm run check:deps`: 259 modules, 0 violations.

## Known Stubs

None. Field `type` metadata on text settings (text/url/list/flag/choice) is descriptive; the schema accepts any text for them today by design (27-17 adds the checks).

## User Setup Required

None.

## Next Phase Readiness

- 27-16 can route every env read through `ENV_SCHEMA` / `settingField` / `SCHEMA_ENTRIES`. Importing schema.ts from outside the envNumber group will move the schema modules out of the D-37 parser group, which envNumberScan, envSentinel and the env matrix's frame attribution depend on; plan for that.
- 27-17's OD-63 behavior commits have the schema hooks they need: text field `type`s, required flags and the rule/check machinery.

## Self-Check: PASSED

- All 18 created files exist (src/config/schema.ts, errors.ts, the 14 schema/*.ts parts, schemaParity.test.ts and its fixture).
- All 8 commits are ancestors of HEAD: 0c41886b, a88ba07e, c581e3b5, 67bd72f5, d49c9462, 9d55f2cb, fe14cd8e, dd2941aa.
- Acceptance re-run: `"zod": "4.6.7"` in package.json (1 line); no `z.coerce.number()` in src; no REQUIRED_ENV_VARS array definition in src; no env recording changed by a 27-15 commit.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
