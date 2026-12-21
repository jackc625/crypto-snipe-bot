---
phase: 27-domain-restructure-runtime-seams
plan: 16
subsystem: config
tags: [config, env, process-env, ast-ban, typescript-compiler-api, zod, qual-04]

requires:
  - phase: 27-15
    provides: "the typed config schema (src/config/schema.ts, SCHEMA_ENTRIES) and the schema-backed env readers"
provides:
  - "Config text readers in src/config/envRead.ts (readEnvText, readTextAssumedSet, isVitest, settingsEnv), re-exported from envNumber.ts"
  - "src/config/ is the only reader of process.env in src/; every src module reads settings through the config readers"
  - "Scripts read schema settings only through the config readers; tool variables stay direct"
  - "test/unit/envBan.test.ts: AST bans for src/ (AC-26) and scripts/ (AC-31)"
  - "test/unit/config/readTiming.test.ts: per-call timing and shell > .env > default precedence (AC-30)"
  - "The env-recording generator takes its variable list from the schema (AC-32)"
  - "F-27-16-01 fixed: the schema lists DASHBOARD_HOST, NODE_ENV and the four *_HONEYPOT_CHECKER_ADDRESS"
affects: [27-17, 27-19, 27-22]

actuals:
  tokens: 28930
  tasks: 3
  commits: 19
plan_head_before: b98ec52a5236aeea82cbe7c63b5310f53b7e18d4
plan_head_after: 0dd1a182a2dc9e99a46a0a716f384b35fac00a17

tech-stack:
  added: []
  patterns:
    - "A setting is read through the config readers on every call: readEnvText(key) for raw text, readEnvNumber/readChainEnvNumber for numbers, readTextAssumedSet(key) where an earlier check required the key (replaces process.env.X!), isVitest() for the runner flag, settingsEnv() where a reader takes a whole env map"
    - "The readers live in a piece of the env-number split (only envNumber.ts imports envRead.ts; dependency-cruiser fragment rule), so the env matrix still attributes a read to the module that called the reader"
    - "Env bans as unit tests over the TypeScript AST (D-12): src/config/ by directory; non-empty guards; scripts banned by the schema's key list"

key-files:
  created:
    - src/config/envRead.ts
    - test/unit/envBan.test.ts
    - test/unit/config/readTiming.test.ts
    - test/unit/config/fixtures/readTimingChild.ts
  modified:
    - src/config/envNumber.ts
    - src/config/loadEnv.ts
    - src/config/schema/core.ts
    - src/config/schema/dashboard.ts
    - src/infra/db/connection.ts
    - src/infra/logger.ts
    - src/infra/notifier.ts
    - src/infra/redact.ts
    - src/chain/registry.ts
    - src/chain/context.ts
    - src/detection/telegramListener.ts
    - src/api/server.ts
    - src/api/middleware/auth.ts
    - src/submission/txSettle.ts
    - src/submission/mev/bloxroute.ts
    - src/submission/mev/flashbots.ts
    - src/submission/mev/gasMath.ts
    - src/submission/mev/passthrough.ts
    - src/submission/mev/reconcileConfig.ts
    - src/exit/exitBudget.ts
    - src/exit/fullSell.ts
    - src/execution/deliberateBuy.ts
    - src/ops/preflight/checks/crossEnv.ts
    - src/ops/preflight/checks/antiRugGate.ts
    - src/ops/preflight/runner.ts
    - src/app/main.ts
    - scripts/pause.ts
    - scripts/resume.ts
    - scripts/red-proof-conversions.ts
    - scripts/db-init.ts
    - scripts/db-upgrade.ts
    - scripts/preflight.ts
    - scripts/audit-honeypot-checker.ts
    - scripts/capture-launch.ts
    - scripts/recover-sell-ladys.ts
    - scripts/telegram-login.ts
    - test/realpath/env/envMatrix.test.ts
    - test/unit/config/schemaParity.test.ts
    - test/unit/rails/envSentinel.test.ts
    - .dependency-cruiser.cjs
    - knip.json

key-decisions:
  - "Config readers sit in src/config/envRead.ts, a piece of the env-number split re-exported by envNumber.ts, so the env matrix's frame attribution and envNumberScan's parser-group exclusion hold without a test-side grouping change"
  - "process.env.X! becomes readTextAssumedSet(key): same missing-value behavior (undefined typed as string), with the earlier check that guarantees the key named at each call site"
  - "Functions that take a whole env map (redaction, cross-key rules, the reconcile config, the Telegram checks) get settingsEnv(), the live process.env per call, never a copy"
  - "src/app/main.ts takes its env map from loadedEnv() in src/config/loadEnv.ts: before the lock the boot entry may load only the Node floor, the env loader and the lock (NAC-6, mainEntry test 4), so it cannot import envNumber.ts; 27-19 moves this into the config init"
  - "F-27-16-01: six settings the bot reads were missing from the schema (AC-27 gap from 27-15); added as optional text fields with no default or range (NAC-7 holds), with an AC-27 check that every .env.example key is a schema setting apart from five named tool keys"
  - "The env-recording generator seeds its list from the schema settings that have a valid value, keeps the names the three modules read plus VITEST, and requires every listed name but VITEST to be a schema setting"

patterns-established:
  - "Reader choice: raw text with the call site's own fallback (readEnvText(k) || default) keeps today's semantics exactly; a numeric parse is never added in a refactor"
  - "Scripts: schema settings through the config readers; tool variables (CI, VITEST, CSB_RAIL_RUN_ID, ETH_FORK_RPC_URL, CAPTURE_ARCHIVE_RPC_URL, ETHERSCAN_API_KEY, PATH, OS folders) stay direct"

requirements-completed: [QUAL-04]

coverage:
  - id: D1
    description: "src/config/ is the only reader of process.env in src/; no process.env.X! outside it (AC-26)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/envBan.test.ts#AC-26: src/config/ is the only reader of process.env in src/ (D-12, AST)"
        status: pass
      - kind: other
        ref: "git grep -nE \"process[.]en[v][.][A-Z_]+!\" -- src ':!src/config' (0 hits)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Each key keeps its read timing and precedence: per-call reads stay per call, shell > .env > default, blank shell = default, .env loads once (AC-30)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/readTiming.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "No script reads a schema setting from process.env; tool variables stay direct (AC-31)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/envBan.test.ts#AC-31: scripts read bot settings only through the config readers (D-12, AST)"
        status: pass
      - kind: unit
        ref: "test/unit/env/entryEnvFirst.test.ts (ENV_ENTRIES and ENV_FREE_SCRIPTS unchanged)"
        status: pass
      - kind: other
        ref: "npm run check:smoke (43/43)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The env-recording generator takes its variable list from the schema, with every env recording unchanged (AC-32)"
    requirement: QUAL-04
    verification:
      - kind: integration
        ref: "test/realpath/env/envMatrix.test.ts (137/137; no file under test/realpath/recordings changed in 27-16)"
        status: pass
    human_judgment: false
  - id: D5
    description: "F-27-16-01: the schema lists every setting .env.example documents apart from five named tool keys (AC-27)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/schemaParity.test.ts#every key .env.example lists is a schema setting, apart from the deploy, verification and capture tool keys (AC-27)"
        status: pass
    human_judgment: false

duration: 39min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 16: Every settings read through the config module Summary

**`src/config/` is now the only reader of `process.env` in `src/`, through per-call readers (readEnvText, readTextAssumedSet, isVitest, settingsEnv). Scripts read bot settings through the same readers. Two AST bans (src/ and scripts/) and a timing/precedence test keep it that way, and the env recordings are byte-equal.**

## Performance

- **Duration:** 39 min
- **Started:** 2026-12-17T07:07:00Z
- **Completed:** 2026-12-17T07:46:19Z
- **Tasks:** 3
- **Files modified:** 46 (4 created)

## Accomplishments

- The env-recording generator (envMatrix) no longer inventories `process.env` accesses with an AST. It seeds from the schema and records what the three modules read at run time. All 137 env recordings compare equal after every commit.
- Config readers were added (src/config/envRead.ts). Every `process.env` read in 24 src files moved to them, each keeping its timing: a read at load stays at load, and a per-call read stays per call.
- The nine `process.env.X!` assertions are gone outside src/config. The `git grep` acceptance gives 0 hits.
- 20 schema-key reads in 9 scripts moved to the readers. Tool variables stay direct, and every script's env-first import order and env-free classification are unchanged.
- test/unit/envBan.test.ts (src rule plus scripts rule, with non-empty guards) and test/unit/config/readTiming.test.ts were added.
- F-27-16-01 was found and fixed: six bot settings were missing from the schema.

## Task Commits

1. **Task 1 (tracer): the generator on the schema, then the first module's reads through config**
   - `59043543` refactor: F-27-16-01, the six missing settings added to the schema (prerequisite: a schema-sourced list would otherwise have dropped the four honeypot keys and changed recordings)
   - `c6c26bb2` test: the envMatrix list comes from the schema (AC-32), with recordings equal
   - `2daffd7a` refactor: readEnvText and isVitest, the readTiming test (written first), and the db connection's VITEST and DB_PATH
   - Tracer gate: the verify block (typecheck, readTiming, db, dbInit, envMatrix, realpath ordering) passed end to end before expanding.
2. **Task 2: every remaining src/ env read through config; the AST env ban**
   - `1a57b219` test: envSentinel scrub coverage takes the schema's text and rule keys (keeps D-64 coverage once literal reads disappear)
   - `6ee27d0b` infra · `99e7eef3` chain · `96170804` detection · `35a12f30` api · `9a356144` submission · `0485d71f` exit · `f61ae700` execution · `f5547acc` ops · `b6eecd97` app (all refactor)
   - `fffeec82` test: envBan src rule (AC-26, D-12)
3. **Task 3: scripts read bot settings through config (AC-31)**
   - `1dd50ebd` pause/resume (plus the red-proof mutation specs) · `03d7aa72` db-init/db-upgrade/preflight · `210bc8a3` audit-honeypot-checker/capture-launch/recover-sell-ladys/telegram-login (refactor)
   - `be1e37b7` test: envBan scripts rule
4. **End checks:** `0dd1a182` test: knip entry for the readTiming child fixture

## Replaced reads, by file, with timing

| File | Key(s) | Reader | Timing |
|---|---|---|---|
| src/infra/db/connection.ts | VITEST, DB_PATH | isVitest, readEnvText | at load |
| src/infra/logger.ts | LOG_LEVEL | readEnvText | at load |
| src/infra/notifier.ts | TELEGRAM_BOT_TOKEN (URL) | readEnvText | at load |
| src/infra/notifier.ts | VITEST, TELEGRAM_CHAT_ID, TELEGRAM_BOT_TOKEN (configured check) | isVitest, readEnvText | per call |
| src/infra/redact.ts | env-map defaults (3) | settingsEnv | per call |
| src/chain/registry.ts | ENABLED_CHAINS, per-chain RPC/WS URL, HONEYPOT_CHECKER_ADDRESS, ANTIRUG_LIVE_EXECUTE, ALLOWLIST_EXTRA(_V2/_V3), ALCHEMY_URL, FLASHBOTS_AUTH_KEY, BLOXROUTE_AUTH_HEADER; cross-key rules' map | readEnvText, settingsEnv | per call (buildChainRegistry) |
| src/chain/context.ts | PRIVATE_KEY (was `!`) | readTextAssumedSet | per call (createChainContext) |
| src/detection/telegramListener.ts | configured check and allow mode (map), TELEGRAM_API_ID/HASH/SESSION (were `!`), TELEGRAM_ALLOWED_SENDERS/CHANNELS | settingsEnv, readTextAssumedSet, readEnvText | per call (listener start) |
| src/api/server.ts | DASHBOARD_ALLOWED_ORIGINS, DASHBOARD_TRUST_PROXY_PROTO, DASHBOARD_HOST | readEnvText | per call (app build / bind) |
| src/api/middleware/auth.ts | DASHBOARD_API_KEY, NODE_ENV | readEnvText | per call (each login) |
| src/submission/txSettle.ts | reconcile config map (2) | settingsEnv | per call |
| src/submission/mev/bloxroute.ts | BLOXROUTE_AUTH_HEADER (was `!`); reconcile map | readTextAssumedSet, settingsEnv | per instance / per call |
| src/submission/mev/flashbots.ts | FLASHBOTS_AUTH_KEY (was `!`); reconcile map; MEV_BUILDERS | readTextAssumedSet, settingsEnv, readEnvText | per instance / per call |
| src/submission/mev/gasMath.ts, passthrough.ts | reconcile map | settingsEnv | per call |
| src/submission/mev/reconcileConfig.ts | default env map; MEV_RESERVE_SELL_GAS | settingsEnv, readEnvText(key, env) | per call |
| src/exit/exitBudget.ts (2), src/exit/fullSell.ts | reconcile map | settingsEnv | per call |
| src/execution/deliberateBuy.ts | reconcile map | settingsEnv | per call |
| src/ops/preflight/checks/crossEnv.ts | ENABLED_CHAINS, FLASHBOTS_AUTH_KEY, BLOXROUTE_AUTH_HEADER, TELEGRAM_API_ID + tuple, per-chain keys, DASHBOARD_API_KEY | readEnvText | per call (check run) |
| src/ops/preflight/checks/antiRugGate.ts | <CHAIN>_ANTIRUG_LIVE_EXECUTE | readEnvText | per call |
| src/ops/preflight/runner.ts | VITEST | isVitest | per call |
| src/app/main.ts | the start env map (ENABLED_CHAINS, DB_PATH, PRIVATE_KEY, VITEST read from it) | loadedEnv (src/config/loadEnv.ts) | at start, before the lock |
| scripts/pause.ts, resume.ts | DASHBOARD_HOST, DASHBOARD_PORT, DASHBOARD_URL, DASHBOARD_API_KEY | readEnvText | per call |
| scripts/db-init.ts | DB_PATH, VITEST | readEnvText, isVitest | per run |
| scripts/db-upgrade.ts | PRIVATE_KEY, DB_PATH | readEnvText | per run |
| scripts/preflight.ts | VITEST, DB_PATH; settings stage map | isVitest, readEnvText, collectEnvProblems() default | per run |
| scripts/audit-honeypot-checker.ts | ETH_RPC_URL | readEnvText | per run |
| scripts/capture-launch.ts | ETH_RPC_URL, ALCHEMY_URL | readEnvText | per run |
| scripts/recover-sell-ladys.ts | ETH_RPC_URL, ALCHEMY_URL, PRIVATE_KEY | readEnvText | per run |
| scripts/telegram-login.ts | TELEGRAM_API_ID, TELEGRAM_API_HASH | readEnvText | per run |

Tool variables still read directly in scripts (not schema settings): CI, VITEST (in check tools), CSB_RAIL_RUN_ID, ETH_FORK_RPC_URL, CAPTURE_ARCHIVE_RPC_URL, ETHERSCAN_API_KEY, PATH/Path, the OS folders, OneDrive*, CSB_MUTANT_SPEC.

## TDD notes (test-first, tdd_mode off)

- **readTiming RED:** run before src/config/envRead.ts existed. Three targets failed: `readEnvText is not a function`, `isVitest is not a function`, and the child exiting 4 because its reader import had nothing to call. The numeric per-call case passed, because readEnvNumber was already per call. Semantic assessment: each target failed because the planned readers were absent, which is the behavior under test, not a harness fault. GREEN: `2daffd7a`.
- **F-27-16-01 RED:** schemaParity's new AC-27 check, run on the schema without the six fields, failed listing exactly DASHBOARD_HOST, NODE_ENV and the four honeypot keys. GREEN: `59043543` (test and fix in one commit, so the suite stays green).
- **envBan scripts rule RED:** before the script commits it listed 20 reads in 9 scripts, plus one unresolved read. GREEN: `be1e37b7`.
- Following the plan's commit convention (`refactor(27-16):` / `test(27-16):` only, no behavior change), the GREEN commits are `refactor`, not `feat`. tdd_mode is off, so no gate applies.
- The detectors' ability to fail was shown by one-off planted files, deleted and never committed (operator rule: no permanent tests of test tools). In src/, 18 forms gave 18 hits, and the comment and string gave none. In scripts/, 8 schema-key forms were flagged, the write, delete and tool key were not, and an unresolvable key was reported.

## Decisions Made

See key-decisions in the frontmatter. In short: the readers are a piece of the env-number split; `!` becomes readTextAssumedSet; map readers get settingsEnv(); main.ts uses the loader's loadedEnv() because of NAC-6; the schema completeness fix is F-27-16-01; the generator is seeded from the schema.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] F-27-16-01: six bot settings missing from the config schema (AC-27 gap from 27-15)**
- **Found during:** Task 1 (planning the schema-sourced env list)
- **Issue:** DASHBOARD_HOST, NODE_ENV and ETH/BSC/BASE/ARB_HONEYPOT_CHECKER_ADDRESS are read by src/ and documented in .env.example, but the schema did not define them. A schema-sourced env list would have dropped the four honeypot keys and changed recordings, and the scripts rule would have let pause/resume keep reading DASHBOARD_HOST directly.
- **Severity (self-graded):** low. Not capital-safety, and no runtime effect: the keys are read the same either way.
- **Fix:** added as optional text fields (no default or range, so NAC-7 holds). Added the AC-27 check in schemaParity (every .env.example key is a schema setting apart from DEPLOY_PRIVATE_KEY, SEPOLIA_RPC_URL, ETHERSCAN_API_KEY, ETH_FORK_RPC_URL and CAPTURE_ARCHIVE_RPC_URL, each named with its reason). 27-15's text-key equality is extended by a named ADDED_BY_27_16 list.
- **Files modified:** src/config/schema/core.ts, src/config/schema/dashboard.ts, test/unit/config/schemaParity.test.ts
- **Committed in:** 59043543

**2. [Rule 2 - Missing critical] envSentinel scrub coverage would have shrunk**
- **Found during:** Task 2 (before the first conversion)
- **Issue:** envSentinel's rails-scrub coverage set took text keys from literal `process.env.X` reads. Moving them to readers would have silently dropped those keys from the check.
- **Fix:** the coverage set also takes the schema parts' stringFields and ruleFields keys, from the parser group's source text. No assertion or recording changed, and all keys are scrubbed.
- **Files modified:** test/unit/rails/envSentinel.test.ts
- **Committed in:** 1a57b219

**3. [Rule 3 - Blocking] The boot entry cannot import the config readers before the lock**
- **Found during:** Task 2 (app domain)
- **Issue:** mainEntry test 4 (NAC-6) pins that the boot entry loads only the Node floor, the env loader pair and the lock before the lock. Importing envNumber.ts there would break that guard.
- **Fix:** `loadedEnv()` in src/config/loadEnv.ts (a module the entry already loads) returns the live process.env, and main.ts calls it. What the entry loads, and the load order, are unchanged. 27-19 replaces this with the config init.
- **Files modified:** src/config/loadEnv.ts, src/app/main.ts
- **Committed in:** b6eecd97

**4. [Rule 3 - Blocking] red-proof mutation specs quote pause/resume source**
- **Found during:** Task 3
- **Issue:** scripts/red-proof-conversions.ts finds exact lines in pause.ts and resume.ts, which this plan rewrites.
- **Fix:** the specs quote the new lines (each `find` matches once in both scripts), with the same mutant semantics.
- **Committed in:** 1dd50ebd

**5. [Rule 1 - Bug, own code] A doc comment tripped envSentinel's literal scan**
- **Found during:** Task 2 (chain domain): my readTextAssumedSet comment quoted a `process.env.KEY!` literal, which envSentinel's text scan read as a key named KEY. I diagnosed it from the failure and reworded the comment before committing.

**6. [Rule 3 - Blocking] knip: the spawned readTiming child read as an unused file.** Registered in knip.json beside the other child fixtures (0dd1a182).

---

**Total deviations:** 6 auto-fixed (2 bugs, 1 missing-critical, 3 blocking). **Impact:** all within the plan's goal; no behavior, default, range or recording changed.

## Issues Encountered

- `ts.skipOuterExpressions` exists at runtime but is not in the TS 6 public types (typecheck failed). It was replaced by a small public-API unwrap before the envBan commit.

## Known Stubs

None.

## Observations for later plans (not findings)

- Two one-line accessors return the live process.env: settingsEnv() (config readers) and loadedEnv() (the env loader, used only by the boot entry). 27-19's config init should leave one.
- readTextAssumedSet keeps today's missing-value behavior (an unset key reads as undefined typed as text). Whether those keys should refuse instead is an OD-63 behavior question for 27-17, not a refactor.
- Comment-only mentions of `process.env` remain in src/app/main.ts, src/ops/preflight/checks/crossEnv.ts and src/risk/riskManager.ts. The AST ban ignores comments by design.

## Checks at the end of the plan

- `npm run format:check` clean. `npm run knip` clean (after 0dd1a182). `test/unit/domainLayout.test.ts` 4/4. `npm run check:smoke` 43/43. `npm run check:deps` 260 modules, 0 violations.
- `git grep -nE "process[.]en[v][.][A-Z_]+!" -- src ':!src/config'`: 0 hits. No file under test/realpath/recordings changed. entryEnvFirst's ENV_ENTRIES and ENV_FREE_SCRIPTS are unchanged.

## User Setup Required

None.

## Next Phase Readiness

- 27-17 (OD-63 behavior) can add checks on the schema's text fields, including the six F-27-16-01 keys. The readers are the single place a behavior change would land.
- 27-19 can move the at-load reads (db connection, logger, notifier URL) and main.ts's loadedEnv() into init. readTiming and envBan already guard the timing and the single reader.

## Self-Check: PASSED

- Created files exist: src/config/envRead.ts, test/unit/envBan.test.ts, test/unit/config/readTiming.test.ts, test/unit/config/fixtures/readTimingChild.ts.
- All 19 commits are ancestors of HEAD (59043543 … 0dd1a182); `git rev-list --count b98ec52a..HEAD` = 19.
- Acceptance re-run: the env ban passes and scans over 100 src/ files and every top-level scripts/*.ts; the `!` grep gives 0 hits; no recording changed; entryEnvFirst tables are unchanged.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-17*
