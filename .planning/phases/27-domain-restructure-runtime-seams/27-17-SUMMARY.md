---
phase: 27-domain-restructure-runtime-seams
plan: 17
subsystem: config
tags: [config, env, zod, od-63, qual-04, behavior, recordings]

requires:
  - phase: 27-15
    provides: "the typed config schema (src/config/schema.ts, ENV_SCHEMA, SCHEMA_ENTRIES)"
  - phase: 27-16
    provides: "src/config/ as the only process.env reader; the env readers; the schema-seeded env matrix"
provides:
  - "resolveEthRpcUrl: ETH_RPC_URL required when eth is enabled, ALCHEMY_URL its alias, one resolver for the bot, the preflight and the scripts (AC-28)"
  - "invalidSettings + validateEnvVars: the boot and the preflight settings stage judge every setting against the whole schema (type, text format, range, required-when, cross-key) (AC-29)"
  - "Text formats on the schema's text settings (http/ws URL, private key, address, address list, chain list, whole number, partial-sell targets, choices)"
  - "The legacy CONFIG module removed; its live readers read the config accessors (AC-28)"
  - ".env.example documents every schema key; envExampleSpecs checks the text keys too (AC-27, D-ENV-EXAMPLE)"
  - "AUD-DB-011 and AUD-DB-016 recorded fixed (Phase 27 closure records)"
affects: [27-19, 27-22]

actuals:
  tokens: 168700
  tasks: 3
  commits: 11
plan_head_before: f00261adae62e51977ce60eb147cade634cbbf9e
plan_head_after: e1e8edee513549740a9fdf06fbb87b999940a98c

tech-stack:
  added: []
  patterns:
    - "A text setting carries its format in the schema (EnvStringSpec.format / allowed / match); fields.ts textProblem judges it as its reader uses the value; free text has no format"
    - "A setting with an alias: readEnvTextWithAlias(key, alias) reads both keys every call; resolveEthRpcUrl is the one eth RPC resolver"
    - "Boot validation = src/config/requiredEnv.ts (exports validateEnvVars): presence check, then invalidSettings over the whole schema; one fatal line, then exit 1"

key-files:
  created:
    - test/unit/config/od63Rules.test.ts
  modified:
    - src/config/envRead.ts
    - src/config/envSpecs.ts
    - src/config/envNumber.ts
    - src/config/envParse.ts
    - src/config/errors.ts
    - src/config/requiredEnv.ts
    - src/config/schema/base.ts
    - src/config/schema/fields.ts
    - src/config/schema/core.ts
    - src/config/schema/antiRug.ts
    - src/config/schema/dashboard.ts
    - src/config/schema/exit.ts
    - src/config/schema/mev.ts
    - src/config/schema/telegram.ts
    - src/config/schema/buy.ts
    - src/chain/registry.ts
    - src/ops/preflight/checks/crossEnv.ts
    - src/infra/providers/index.ts
    - src/exit/config.ts
    - src/exit/sellFloor.ts
    - src/exit/sellPolicy.ts
    - src/execution/snipeV2.ts
    - src/execution/snipeV3.ts
    - src/app/orchestrator.ts
    - scripts/capture-launch.ts
    - scripts/recover-sell-ladys.ts
    - scripts/red-proof-conversions.ts
    - .dependency-cruiser.cjs
    - .env.example
    - test/.env.test
    - test/realpath/env/envMatrix.test.ts
    - test/realpath/preflightKeys.test.ts
    - test/unit/envExampleSpecs.test.ts
    - test/unit/envExampleReadSync.test.ts
    - test/unit/config/schemaParity.test.ts
    - test/unit/configEnvVar.test.ts
    - test/realpath/recordings/env/ (129 files changed, 6 deleted)
    - .planning/audit/findings/AUD-DB-011.json
    - .planning/audit/findings/AUD-DB-016.json
  deleted:
    - src/config/legacy.ts

key-decisions:
  - "ETH_RPC_URL carries requiredWhen (eth enabled, through the registry's own ENABLED_CHAINS parse, now shared as enabledChainNames) and alias ALCHEMY_URL; the conflict WARN lives in the preflight settings stage (collectEnvProblems), worded by key name only"
  - "Boot validation stays where the presence check ran (requiredEnv.ts at config load), now running the whole schema after it; the zod parse reads process.env through zod frames, so the env matrix's variable list does not grow"
  - "Text formats follow each reader: LIVE_EXECUTE and DASHBOARD_TRUST_PROXY_PROTO compare exactly (the readers take only 'true' / '1'); NETWORK lowercased; the MEV flags trimmed and lowercased; WS URLs accept http(s) (the ws library converts it); 13 credential/ID/path keys stay free text"
  - "PARTIAL_SELL_TARGETS is checked with its own parser, moved into the config base and re-exported by src/exit/config.ts, so the refusal keeps today's words (D-06)"
  - "Legacy CONFIG removal keeps the validation trigger graph: requiredEnv.ts is imported for its side effect by the orchestrator and the provider module (every module that statically reached the legacy module reaches one of the two)"
  - "Tests that mocked the legacy module mock the validation module instead; differing mock values become the env the accessor reads (or, for constants, values on the loaded exitConfig); no assertion or expected value changed"
  - "Five keys the chain registry requires per enabled chain (BSC_/BASE_/ARB_RPC_URL, FLASHBOTS_AUTH_KEY, BLOXROUTE_AUTH_HEADER) stay out of the boot presence check: moving that refusal would change their unset recordings (NAC-7)"

patterns-established:
  - "Recording diffs of a behavior commit are checked by script: unset, empty and valid cases and _baseline.json byte-equal; every changed case named and its new outcome classified"

requirements-completed: [QUAL-04]

coverage:
  - id: D1
    description: "ETH_RPC_URL required when eth is enabled, ALCHEMY_URL its alias; one resolver for the bot, the preflight and every script; WARN by key name when both differ (AC-28, NAC-8)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/od63Rules.test.ts#AC-28 (7 cases incl. the one-resolver invariant)"
        status: pass
      - kind: integration
        ref: "test/realpath/preflightKeys.test.ts#(f) ETH_RPC_URL and ALCHEMY_URL set and different"
        status: pass
    human_judgment: false
  - id: D2
    description: "Boot and preflight refuse a malformed value of any schema key naming it; limits inclusive; blanks mean the default; secret values never shown (AC-29, NAC-8)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/config/od63Rules.test.ts#AC-29 (table-driven over SCHEMA_ENTRIES)"
        status: pass
      - kind: integration
        ref: "test/realpath/env/envMatrix.test.ts (131/131, recordings re-recorded in OD-63 commits)"
        status: pass
      - kind: integration
        ref: "test/realpath/secretRedaction.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The legacy CONFIG constants are gone; live readers use the config accessors (AC-28)"
    requirement: QUAL-04
    verification:
      - kind: other
        ref: "git grep -nE 'export const CONFIG\\b' -- src (no hit); npm run typecheck; npm run check:vi-mock"
        status: pass
      - kind: unit
        ref: "90 unit/integration files of every former CONFIG reader (988/988)"
        status: pass
    human_judgment: false
  - id: D4
    description: ".env.example holds every schema key with its default and description; the sync test fails when they differ (AC-27, D-ENV-EXAMPLE)"
    requirement: QUAL-04
    verification:
      - kind: unit
        ref: "test/unit/envExampleSpecs.test.ts (text keys + fixture case), test/unit/envExampleReadSync.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "Env recordings change only in behavior(27-17) commits citing OD-63; unset and valid records equal except the alias rule's ALCHEMY_URL and the CONFIG removal (AC-32, NAC-7)"
    requirement: QUAL-04
    verification:
      - kind: other
        ref: "npm run check:commits (RESULT PASS); per-case diff script over every changed record"
        status: pass
    human_judgment: false
  - id: D6
    description: "AUD-DB-011 and AUD-DB-016 recorded fixed with Phase 27 closure records"
    requirement: QUAL-04
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage (RESULT PASS)"
        status: pass
    human_judgment: false

duration: 47min
completed: 2026-12-17
status: complete
---

# Phase 27 Plan 17: The OD-63 behavior changes Summary

**ETH_RPC_URL is the required eth key with ALCHEMY_URL as its alias through one resolver, the boot and the preflight judge every setting against the whole zod schema (text formats included), the legacy CONFIG module is gone, and .env.example matches the schema both ways; three behavior(27-17) commits citing OD-63 carry every recording change.**

## Performance

- **Duration:** 47 min
- **Started:** 2026-12-17T07:56:42Z
- **Completed:** 2026-12-17T08:43:48Z
- **Tasks:** 3 (Task 1 a tracer: verified end to end before expanding)
- **Files:** 200 (1 created, 7 deleted, 192 modified, 129 of them env recordings)

## Accomplishments

- **AC-28 (Task 1):** `resolveEthRpcUrl` (src/config/envRead.ts) is the one eth RPC resolver: ETH_RPC_URL, or ALCHEMY_URL when ETH_RPC_URL is unset or blank. The chain registry, the legacy RPC table (later the provider module), the bot preflight's per-chain RPC rule, `scripts/recover-sell-ladys.ts` and `scripts/capture-launch.ts` use it. No ALCHEMY_URL read is left outside src/config/ (AST invariant test). ALCHEMY_URL is no longer required on its own; the boot refuses only when eth is enabled and neither key is set, naming ETH_RPC_URL and its alias. `npm run preflight` prints one `WARN setting ETH_RPC_URL:` line, naming both keys and neither value, when both are set and differ.
- **AC-29 (Task 2):** each text setting has a format the schema checks (see Operator note). The boot (`validateEnvVars`) runs the whole schema after the presence check and refuses with one fatal line `Invalid environment variables` listing every refusal, then exit 1. The preflight settings stage also names every missing required key and every malformed text key before any runtime module loads.
- **AC-28 (Task 3):** src/config/legacy.ts is deleted. Exit settings come from `src/exit/config.ts` through the config readers, the routine slippage is the constant `ROUTINE_SLIPPAGE_PERCENT` (5), and the provider module reads NETWORK, its RPC table and PRIVATE_KEY at load. The NETWORK check is gone; the schema covers it.
- **AC-27:** `.env.example` documents all 173 schema keys. Two keys were added: MEV_SELL/BUY_COINBASE_BRIBE_ENABLED, schema keys the settings stage now reads. envExampleSpecs now checks text keys for their label, their default clause, the allowed values of a choice, alias naming and that no key value appears.
- AUD-DB-011 and AUD-DB-016 are recorded fixed (closure records c8271b77, 8f5b25a2). `check.ts --stage triage` RESULT PASS.

## Task Commits

1. **Task 1 (tracer): ETH_RPC_URL required, ALCHEMY_URL its alias**
   - `3165c1e9` test(27-17): RED. 7/7 unit cases and preflightKeys (f) fail on assertions.
   - `c07c1e53` behavior(27-17): ETH_RPC_URL required, ALCHEMY_URL its alias (OD-63). `Fixes: AUD-DB-011`.
   - `c8271b77` docs(27-17): AUD-DB-011 closure record.
   - `9046f21d` test(27-17): crossEnvRules clears ALCHEMY_URL too (follow-up, see Deviations 1).
2. **Task 2: every setting against the schema**
   - `a9f275a6` test(27-17): RED. The 5 new behavior cases fail on the assertion that the config module exports `invalidSettings`. The limit table already passed: 27-15 fields.
   - `d23a2137` behavior(27-17): boot and scripts validate every setting against the schema (OD-63). `Fixes: AUD-DB-016`.
   - `8f5b25a2` docs(27-17): AUD-DB-016 closure record.
3. **Task 3: legacy CONFIG removed; .env.example in sync**
   - `84e4fa80` test(27-17): the invariant case gets the 60 s source-walk limit (see Deviations 3).
   - `6fa08d5c` behavior(27-17): remove the legacy CONFIG constants (OD-63).
   - `c9ec5bfb` docs(27-17): .env.example documents every schema key; the sync test checks the text keys.
4. `e1e8edee` test(27-17): F-27-17-01 recorded (see Findings).

## Behavior commits, their OD-63 citation and every recording they changed

Every one of these commits has a `behavior(27-17):` subject and cites OD-63; `npm run check:commits` RESULT PASS after each. A script compared every changed recording with its parent commit, case by case.

### c07c1e53: ETH_RPC_URL required, ALCHEMY_URL its alias (OD-63)

| Record | Case | Old | New |
|---|---|---|---|
| ALCHEMY_URL.json | unset, empty | config exit 1, fatal "Missing required environment variables" (ALCHEMY_URL); registry exit from config | no change from baseline (ETH_RPC_URL is set, so an unset alias is accepted: the alias rule itself) |

All other records, `_baseline.json` included, are byte-equal.

### d23a2137: boot and scripts validate every setting against the schema (OD-63)

128 files changed. Only the `0` case (109 files) and the `abc` case (128 files) changed. Every unset, empty and valid case is byte-equal, and so is `_baseline.json` (NAC-7). In every changed case the new outcome is the same: **config exit 1** with a fatal "Invalid environment variables" line whose list names the key, **registry exit** from config, and the risk gate's own result unchanged. Old kinds, grouped:

| Old kind (cases) | Records |
|---|---|
| 0 and abc: no change from baseline (accepted) | ALCHEMY_URL, ETH/BSC/BASE/ARB_ANTIRUG_LIVE_EXECUTE, TELEGRAM_API_ID |
| 0 and abc: registry exit | ENABLED_CHAINS, ETH/BSC/BASE/ARB_ANTIRUG_ALLOWLIST_EXTRA, _V2, _V3 (12) |
| 0 and abc: registry threw | per chain ETH/BSC/BASE/ARB: ANTIRUG_BACKFILL_CAP_BLOCKS, ANTIRUG_CIRCUIT_BREAKER_TRIGGERS, ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS, ANTIRUG_CONFIRM_BLOCKS, ANTIRUG_GAS_MULTIPLIER, ANTIRUG_LP_REMOVAL_PCT, ANTIRUG_MAX_BACKFILL_BLOCKS, ANTIRUG_MAX_GAS_PRICE_GWEI, ANTIRUG_RETRY_BLOCKS, BLOCK_AGE_TOLERANCE_SEC, CONFIRM_DEPTH, MAX_CAPITAL, MAX_GAS_PRICE_GWEI, MIN_LIQUIDITY, PRIORITY_FEE_FLOOR_GWEI, PRIORITY_FEE_STEP_GWEI, SNIPE_AMOUNT (68) |
| abc only: registry threw (0 is valid) | per chain: FACTORY_RESCAN_BLOCKS, GAS_BUFFER, MAX_BUY_TAX_BPS, MAX_SELL_TAX_BPS (16) |
| 0 and abc: registry value (accepted) | ETH/BSC/BASE/ARB_HONEYPOT_CHECKER_ADDRESS, ARB/BASE_RPC_URL, ETH/BSC/BASE/ARB_WS_URL, FLASHBOTS_AUTH_KEY (11) |
| 0 and abc: config value and registry value (accepted) | ETH_RPC_URL, BSC_RPC_URL |
| 0 and abc: risk threw | DAILY_LOSS_PCT, MAX_POSITION_SIZE |
| abc only: risk threw (0 is valid) | MAX_OPEN_POSITIONS, MAX_TOTAL_EXPOSURE, SNIPE_COOLDOWN_MS |
| 0 and abc: config exit ("Unsupported network") | NETWORK |
| 0 and abc: config value (accepted) | PARTIAL_SELL_TARGETS, PRIVATE_KEY |
| 0 and abc: config threw (EnvNumberError / trailing check) | STOP_LOSS_PCT, TRAILING_STOP_PCT, TRAILING_MIN_PCT, TRAILING_MAX_PCT |

6 + 13 + 68 + 16 + 11 + 2 + 2 + 3 + 1 + 2 + 4 = 128 files. The 13 in the second group are ENABLED_CHAINS plus 12 allowlist keys. The envMatrix AC-28 case now reads the refusal from the boot validation's fatal line. The text is the same where a refusal existed before.

### 6fa08d5c: remove the legacy CONFIG constants (OD-63)

| Record | Change |
|---|---|
| _baseline.json | `outcome.config.value` `{CONFIG: {...}}` becomes `{}` (the config module is now the boot validation and records no value). The env list loses NETWORK, PARTIAL_SELL_TARGETS, STOP_LOSS_PCT, TRAILING_STOP_PCT, TRAILING_MIN_PCT and TRAILING_MAX_PCT, which only the legacy CONFIG read among the three matrix modules. Registry and risk outcomes are equal. |
| NETWORK.json, PARTIAL_SELL_TARGETS.json, STOP_LOSS_PCT.json, TRAILING_STOP_PCT.json, TRAILING_MIN_PCT.json, TRAILING_MAX_PCT.json | deleted (their key left the list) |
| BSC_RPC_URL.json | unset and empty lose `config.value.CONFIG.rpc.bsc` (the public fallback CONFIG captured); the registry exit is unchanged |

The matrix now has 131 cases (129 variable files plus the baseline and VITEST tests). The six dropped keys are still covered for blank → default, `abc` refused and the min/max limits by od63Rules' table over the schema, and by configEnvVar and the exit tests.

## TDD notes

- Task 1 RED (`3165c1e9`): 7/7 unit cases failed on assertions: the exports were missing, the cross-env rule refused an ALCHEMY_URL-only setup, there were 4 ALCHEMY_URL reads outside config, and no WARN line appeared. preflightKeys (f) also failed on its assertion. GREEN at `c07c1e53`.
- Task 2 RED (`a9f275a6`): the 5 new behavior cases failed on the export assertion for `invalidSettings`. The limit table passed before the change (the 27-15 fields already enforced the limits) and is kept as the AC-29 limit table. GREEN at `d23a2137`.

## Deviations from Plan

### Auto-fixed issues

**1. [Rule 1 - Bug] The Task 1 change left test/unit/preflight/crossEnvRules.test.ts red**
- **Found during:** Task 2's broader unit run.
- **Issue:** that test cleared ETH_RPC_URL but not the ALCHEMY_URL from test/.env.test, so after `c07c1e53` its two "ETH_RPC_URL missing" cases no longer fired. The test was not in the plan's gate for Task 1, and the suite was red on it from `c07c1e53` to `9046f21d`.
- **Fix:** its baseline now also clears ALCHEMY_URL. No assertion changed. Commit `9046f21d`.

**2. [Rule 3 - Blocking] Test fixtures with values the boot now refuses**
- TELEGRAM_API_ID `test-api-id` (configEnvVar, inclusionReconciliationConfig) became `12345`. FLASHBOTS_AUTH_KEY `test-flashbots-key` (antiRugConfig) became a 64-hex key. These are inputs only; no assertion changed. Committed in `d23a2137`.

**3. [Rule 1 - Bug] The od63Rules invariant case failed in a 90-file parallel run**
- It walks src/ and scripts/ (1.5 s alone). In the big run it failed, and it passed alone and in the same run once it had a 60 s limit. I did not capture the failure message, so this is diagnosed as the 5 s default time limit (the case's only slow step) from that evidence. Commit `84e4fa80` gives it the 60 s that other source-walk cases use.

**4. [Process] Recording deletions landed in a test: commit, corrected before anything else**
- The `git rm` of the six orphaned recordings, and of src/config/legacy.ts, was staged when I committed the timeout fix. That test commit therefore removed recordings, and check:commits flagged it (protected-change-not-behavior).
- The two commits were local and unpushed. I undid them with `git reset --soft HEAD~2` (the working tree was untouched) and recommitted: the test commit with its one file (`84e4fa80`), and every deletion inside the behavior commit (`6fa08d5c`). check:commits then gave RESULT PASS. No recording change remains outside a behavior(27-17) OD-63 commit.

**5. [Rule 2] Two schema keys missing from .env.example**
- MEV_SELL/BUY_COINBASE_BRIBE_ENABLED are reserved, not-yet-wired schema keys. The settings stage now reads every schema key, so they were added to .env.example and test/.env.test (default false) in `d23a2137`. The plan scope adds every schema key (D-ENV-EXAMPLE).

**6. [Scope note] Preflight stage 1 also names missing required keys**
- "Each script's settings check runs the full schema (… required-when …)", so collectEnvProblems now lists missing required keys as FAIL lines. Before, preflight reached them only in stage 2, through the config module's fatal line.

**Total deviations:** 6 (3 bugs, 1 blocking, 1 missing piece, 1 process). No default, range or trading threshold changed. No capital-safety bug was found.

## Findings (graded by the executor)

- **F-27-17-01 (S4, non-capital, recorded, not fixed).** A whitespace-only ENABLED_CHAINS enables no chain in the chain registry, while D-19 / AC-29 say blank means the default (eth). Since 27-17, the eth RPC required-when rule shares that parse, so the two stay consistent. Fixing it would turn eth trading on for a setup that trades nothing today. That is neither a refusal nor the alias rule, so it is out of NAC-7's OD-63 scope. Proven by the green case in test/unit/config/od63Rules.test.ts (`e1e8edee`), which fails once the parse follows D-19. Fail-closed today.

## Observations for later plans (not findings)

- Five keys the chain registry requires per enabled chain (BSC_/BASE_/ARB_RPC_URL, FLASHBOTS_AUTH_KEY, BLOXROUTE_AUTH_HEADER) are not in the schema's requiredWhen. The registry refuses them at its boot step, and .env.example labels them `[REQUIRED when <chain> is enabled]` (envExampleSpecs REGISTRY_REQUIRED). Moving them into the presence check would change their unset recordings.
- `src/config/requiredEnv.ts` runs on import from the orchestrator and the provider module, as the legacy module did. 27-19's config init can replace both side-effect imports with one init call.
- The provider module still reads the legacy NETWORK key and RPC table at load, for the no-argument `getProvider()`. Only test/unit/provider.test.ts reaches it.
- The two reserved MEV bribe flags are read only by validation. Wiring or dropping them is an operator scope question, as AUD-DB-016's recommendation said.

## Operator note (plain language)

After this plan, some `.env` values that start today will stop the bot at startup, before it trades. The bot names the setting (never its value) in one line, `Invalid environment variables` or `Missing required environment variables`, and exits. Run the read-only check `npm run preflight` first. It names every such setting as `FAIL setting <KEY>: ...` (or `WARN`) without starting the bot.

What now refuses to start:
- **ETH_RPC_URL / ALCHEMY_URL:** with eth enabled (ENABLED_CHAINS unset means eth), at least one must be set. ALCHEMY_URL alone still works, as the alias. If both are set to different values, the bot uses ETH_RPC_URL and preflight shows a WARN naming both keys.
- **URLs:** ETH/BSC/BASE/ARB_RPC_URL, ALCHEMY_URL and DASHBOARD_URL must be http:// or https:// URLs. The *_WS_URL keys must be ws://, wss://, http:// or https://.
- **Keys:** PRIVATE_KEY and FLASHBOTS_AUTH_KEY must be 64 hex digits (0x optional).
- **Addresses:** each *_HONEYPOT_CHECKER_ADDRESS, and each entry of the *_ANTIRUG_ALLOWLIST_EXTRA* lists, must be 0x plus 40 hex digits.
- **ENABLED_CHAINS:** only eth, bsc, base and arb, comma-separated.
- **TELEGRAM_API_ID:** a whole number.
- **PARTIAL_SELL_TARGETS:** must parse as tiers, for example `2x:50,5x:25`.
- **LOG_LEVEL:** one of trace, debug, info, warn, error, fatal, silent, in lower case.
- **NETWORK:** one of sepolia, mainnet, bsc.
- **Flags:** each *_ANTIRUG_LIVE_EXECUTE must be exactly `true` or `false`. Before, anything else silently meant dry-run, so an existing `TRUE` or `1` now stops the boot instead of quietly running dry-run. DASHBOARD_TRUST_PROXY_PROTO must be `0` or `1`. MEV_RESERVE_SELL_GAS and the two bribe flags must be true or false.
- **Number settings:** a value that is not a number, or is outside its range, now stops the boot at startup with the same message as before. Before, some were refused only when first used.
- Empty or blank values still mean "use the default" everywhere. No default or range changed.

## Checks at the end of the plan

- `npm run format:check` clean; `npm run knip` clean; test/unit/domainLayout.test.ts 4/4; `npm run check:smoke` 43/43; `npm run check:commits` RESULT PASS; `node .planning/audit/tools/check.ts --stage triage` RESULT PASS.
- `npm run check:deps` 0 violations (259 modules); `npm run check:vi-mock` 0 violations; `npm run check:census` 0 problems; typecheck clean.
- No `export const CONFIG` under src/. AUD-DB-011 and AUD-DB-016 triage: phase "27", outcome fixed.

## Known Stubs

None.

## User Setup Required

None. Run `npm run preflight` against the real .env before the next start (see the operator note).

## Next Phase Readiness

27-18 onward can rely on one schema-validated config surface. 27-19 can fold the two side-effect imports of the boot validation into config init.

## Self-Check: PASSED

- Files: test/unit/config/od63Rules.test.ts exists; src/config/legacy.ts is absent; .env.example documents 173 schema keys.
- Commits on this branch: 3165c1e9, c07c1e53, c8271b77, 9046f21d, a9f275a6, d23a2137, 8f5b25a2, 84e4fa80, 6fa08d5c, c9ec5bfb, e1e8edee (11 since f00261ad).
