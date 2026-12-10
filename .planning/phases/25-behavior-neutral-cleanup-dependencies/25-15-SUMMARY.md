---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 15
subsystem: env-loading
tags: [clean-04, dotenv, env-first, d-03, log-level, rails, golden-master]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-14 dead-code deletions; W2 gate passed (25-13); Prettier and format:check (25-12)"
provides:
  - "src/env/loadEnv.ts: loadEnvOnce({ holdBack? }), the one dotenv caller in src/ (Symbol.for('crypto-snipe-bot.envLoaded') once-guard, VITEST gate, explicit path/override:false/quiet:true, shell wins)"
  - "src/env/load.ts (plain) and src/env/loadLegacyLogOrder.ts (holds LOG_LEVEL back, D-03): side-effect entry modules that export nothing"
  - "src/main.ts first import is the legacy-log-order loader; readStartEnv deleted; config.ts and notifier.ts no longer load .env"
  - "vitestFlagChild prints `loaded-keys: <keys>` before its JSON line; envMatrix counts the loader's VITEST read under the config label"
affects: [25-16, 25-20, 25-21, 26, 27, 29]

actuals:
  tokens: 15800
  tasks: 2
  commits: 2
plan_head_before: 3d43e8a52809e42e836a5d13962096ca99ac1355
plan_head_after: 2c99f691d219e0d010065f7a3083a8d824547426

tech-stack:
  added: []
  patterns:
    - "Env loads once, as the entry point's first import: `import './env/load';` or `import './env/loadLegacyLogOrder';` (side-effect only, so it stays first under Phase 26's ESM hoisting)"
    - "Tests find the env entry modules by their top-level loadEnvOnce call (no argument = plain; holdBack containing 'LOG_LEVEL' = legacy) and the loader by its loadEnvOnce export, never by file name"

key-files:
  created:
    - src/env/loadEnv.ts
    - src/env/load.ts
    - src/env/loadLegacyLogOrder.ts
    - test/unit/env/loadEnv.test.ts
    - test/unit/env/fixtures/loadEnvProbe.ts
  modified:
    - src/main.ts
    - src/config.ts
    - src/utils/notifier.ts
    - src/preflight.ts
    - test/realpath/env/envMatrix.test.ts
    - test/realpath/env/fixtures/vitestFlagChild.ts
    - test/unit/rails/dotenvSrcSkip.test.ts
    - test/rails/probes/dotenvProbe.ts
    - test/rails/probes/notifierProdPathProbe.ts
    - test/realpath/triage/AUD-DB-005.test.ts
    - test/realpath/triage/fixtures/logLevelOrder.ts
    - test/unit/mainEntry.test.ts
    - test/unit/configEnvVar.test.ts

key-decisions:
  - "The loader's once-guard is set before the VITEST check (as RESEARCH Pattern 1 sketches): a skipped first load also marks the guard, so no later call in that process loads the file"
  - "process.env.LOG_LEVEL from .env now stays out of process.env for the whole bot process (before, config.ts copied it in after the logger had read it). Nothing in src/ reads LOG_LEVEL after load (only logger.ts:7 at load; config.ts lists it as optional and never reads it), so nothing observable changes"
  - "D-03 reachability check before removing config/notifier's loads: only src/main.ts used config.ts's load; the two scripts that reach config or notifier (preflight, audit-honeypot-checker) load .env themselves first, so no entry point lost its .env load"
  - "AUD-DB-005's precondition 'src/config loaded LOG_LEVEL from .env' cannot hold under the hold-back, so it now checks that the file really loaded (a probe key reached process.env) and that LOG_LEVEL stayed out of process.env; the knownBug claim and values are unchanged"
  - "mainEntry case (4) also asserts the boot entry's first statement is a side-effect import of the legacy-log-order module, and that a real load brings in exactly main, the lock, that module and the loader"

patterns-established:
  - "A probe that proves a second load does nothing first deletes the keys the first load added, then loads again (second module, direct calls, and a fresh copy of the loader module)"

requirements-completed: [CLEAN-04]

coverage:
  - id: D1
    description: "One loader, once-only (AC-14, R5 adjacency, duplicate instance), shell wins, D-03 hold-back, VITEST '' loads and '0'/'abc'/'true' skip"
    requirement: CLEAN-04
    verification:
      - kind: unit
        ref: "test/unit/env/loadEnv.test.ts (5/5, railed children with a fake .env in a temp cwd)"
        status: pass
    human_judgment: false
  - id: D2
    description: "main.ts first import is the legacy-log-order loader; readStartEnv gone; config.ts and notifier.ts name no dotenv; env matrix byte-identical"
    requirement: CLEAN-04
    verification:
      - kind: other
        ref: "Task 1 <automated> as written: loadEnv.test 5/5, envMatrix 137/137, no recordings diff, 0 'injecting env', loaded-keys pin present, 0 dotenv in config+notifier, 0 readStartEnv, first import check -> VERIFY_EXIT=0"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-15/AC-66: the real .env is never loaded under tests; the src/ site is the loader (static + rails); config and notifier make zero .env attempts even without VITEST; production path posts as before"
    requirement: CLEAN-04
    verification:
      - kind: unit
        ref: "Task 2 <automated> as written: dotenvSrcSkip, mainEntry, configEnvVar, sourceTextGate, loadEnv (5 files 45/45)"
        status: pass
    human_judgment: false
  - id: D4
    description: "D-03: LOG_LEVEL from .env stays ignored; AUD-DB-005 still observes 'info'"
    requirement: CLEAN-04
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-DB-005.test.ts (1/1)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Boot order, env scanners and gate tools still green after the change"
    verification:
      - kind: other
        ref: "envExampleReadSync + envNumberScan 19/19; mainStartup + directEntryGuard 7/7; realpath ordering/boot 7/7; tsc root and bot 0; format:check pass; check:commits RESULT PASS 0 violations; check:vi-mock 0 violations; check.ts --stage phase24 --through-wave D RESULT PASS fail=0 pending=0"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 15: Env Loads Once, as the First Import (src/) Summary

**src/ now has one dotenv caller, `loadEnvOnce` in src/env/loadEnv.ts (Symbol.for once-guard, the old VITEST gate, explicit path / override:false / quiet:true, shell wins). Two side-effect entry modules import it, and src/main.ts imports the LOG_LEVEL-holding one first, so `.env`'s LOG_LEVEL stays ignored (D-03). config.ts and notifier.ts no longer load `.env`. The env-matrix golden master is byte-identical (137/137, no recording touched).**

## Performance

- **Duration:** about 25 min
- **Started:** 2026-12-09T19:32:06Z
- **Completed:** 2026-12-09T19:57Z
- **Tasks:** 2
- **Files modified:** 18 (5 created, 13 changed), plus deferred-items.md

## Accomplishments

- **Loader (Task 1, 2b1d3e92):** `loadEnvOnce({ holdBack? })` reads `<cwd>/.env` into a private object and copies only the keys the shell left unset. Passing the options explicitly means DOTENV_PATH and DOTENV_OVERRIDE in a shell cannot redirect the load or override shell values (Pitfall 14). It skips the file when VITEST is truthy, exactly as config.ts:6 did. `src/env/load.ts` calls `loadEnvOnce()`. `src/env/loadLegacyLogOrder.ts` calls `loadEnvOnce({ holdBack: ['LOG_LEVEL'] })`. Neither exports anything, so knip sees the loader's real consumers.
- **main.ts:** its first import is `import './env/loadLegacyLogOrder';`. `readStartEnv` and the dotenv import are gone, and the start decision reads `process.env`. The header still describes the boot order correctly, and the env explanation sits right under the first import, so that import stays inside the first 30 lines.
- **config.ts / notifier.ts:** their dotenv imports and gated loads are removed. The comment in src/preflight.ts no longer claims that config loads `.env` (comment-only change).
- **Golden master (Pitfall 4):** vitestFlagChild imports the plain loader and then config, and prints `loaded-keys: <added keys>`. envMatrix finds the loader by its `loadEnvOnce` export and counts the loader's VITEST read under the config label. The old check of dotenv's stdout banner is now an exact check of that line: `loaded-keys: FAKE_ENV_PROBE_KEY` when the file loaded, `loaded-keys: ` when it was skipped. No recording changed.
- **Loader test:** test/unit/env/loadEnv.test.ts runs 7 railed children. It covers: a second load of any kind does nothing (a second entry module, two direct calls with different options, and a fresh copy of the loader module); the shell wins; the legacy module holds LOG_LEVEL back while the plain one loads it; VITEST `''` loads the file while `0`, `abc` and `true` skip it.
- **Test fallout (Task 2, 2c99f691):** dotenvSrcSkip now treats the loader as the src/ site. A static check shows that in src/ only the module exporting loadEnvOnce names dotenv. The rails cases show the loader reading `.env` only without VITEST, and config and notifier loaded alone making zero read attempts even without VITEST. The pause, resume and preflight sites are unchanged until 25-16. The production-path probe loads the loader first and posts exactly as before. AUD-DB-005 still observes `info`. mainEntry case (4) allows exactly the legacy loader as main's first import, found by its call and never by a file name. The readStartEnv case is deleted. configEnvVar's dotenv mock is removed.

## Task Commits

1. **Task 1 (tracer): the loader, main.ts first import, config/notifier without dotenv, env matrix unchanged:** `2b1d3e92` (refactor)
2. **Task 2: src-side env test fallout:** `2c99f691` (refactor)

Tracer gate: not auto mode, human_verify_mode end-of-phase, and the verify is automated only. The verify was re-run as written on the final content (VERIFY_EXIT=0) before Task 2 started. No checkpoint.

## Files Created/Modified

- `src/env/loadEnv.ts`, `src/env/load.ts`, `src/env/loadLegacyLogOrder.ts`: the loader and its two entry modules
- `src/main.ts`: loader as the first import; readStartEnv removed
- `src/config.ts`, `src/utils/notifier.ts`: dotenv removed
- `src/preflight.ts`: one comment rewritten
- `test/unit/env/loadEnv.test.ts`, `test/unit/env/fixtures/loadEnvProbe.ts`: new loader test and its probe
- `test/realpath/env/envMatrix.test.ts`, `test/realpath/env/fixtures/vitestFlagChild.ts`: the harness models "loader, then config"
- `test/unit/rails/dotenvSrcSkip.test.ts`, `test/rails/probes/dotenvProbe.ts`, `test/rails/probes/notifierProdPathProbe.ts`: rails tests updated for the loader
- `test/realpath/triage/AUD-DB-005.test.ts`, `test/realpath/triage/fixtures/logLevelOrder.ts`: loads in the bot's order behind the legacy loader
- `test/unit/mainEntry.test.ts`, `test/unit/configEnvVar.test.ts`: pins updated

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Own error, caught by the verify] main.ts header pushed the first import past line 30**
- **Found during:** Task 1 verify (first run exited 1. Both test files passed; the `head -n 30 | grep '^import'` check failed).
- **Fix:** the added env paragraph now sits directly under `import './env/loadLegacyLogOrder';` instead of in the header, so the header keeps its original length.
- **Verification:** Task 1 verify re-run as written: VERIFY_EXIT=0.
- **Committed in:** 2b1d3e92

**2. [Rule 2 - Correctness of the proof] AUD-DB-005 precondition changed**
- **Found during:** Task 2
- **Issue:** the old precondition `levelFromConfigFile === 'debug'` ("src/config loaded LOG_LEVEL from .env") is false by design under the D-03 hold-back. Dropping it would let the proof pass even if no file loaded.
- **Fix:** the fake .env also sets a probe key. The test requires that key to have loaded (`envFileLoaded`) and LOG_LEVEL to be absent from process.env (`levelInProcessEnv` null). knownBug is unchanged.
- **Committed in:** 2c99f691

**3. [Rule 2 - Scope check] Extra test files run once (not in the plan's verify)**
- main.ts's boot order and the new computed `process.env[key]` write in src/ are covered by tests outside the plan's list. These were run once: envExampleReadSync + envNumberScan (19/19), mainStartup + directEntryGuard (7/7) and realpath ordering/boot (7/7). The gate tools for this change were also run: check:commits PASS, check:vi-mock 0 violations, and check.ts --stage phase24 --through-wave D PASS. AUD-DB-005 has no proof record, so check.ts was precautionary.

---

**Total deviations:** 3 (1 self-caught layout error, 1 proof-precondition correction, 1 extra-checks note)
**Impact on plan:** no scope change and no behavior change. No recording changed, and no assertion was loosened.

## Issues Encountered

- **D-STOP-THE-LINE check:** `git status -- test/realpath/recordings` is empty and check:commits shows 0 violations. The D-03 inventory holds: LOG_LEVEL is the only value read before the old first load, and it is held back for main. Every other key reaches the bot's modules with its old value, because dotenv never overrode shell values before and the loader does not either. The bot's start no longer prints dotenv's stdout banner, which `quiet: true` removes. That banner is not on the decision trace.
- An ad-hoc `tsc` over the touched test files reports errors that the changes did not cause: two script-mode fixtures each declare a global `main()`, and `import.meta` fails under the flags I used. CI type-checks only `src/` (root and bot configs), and both of those pass.
- sourceTextGate.test.ts needed no change. None of its pins names config's dotenv line; its `src/config.ts` strings are synthetic fixture bodies.

## Known Stubs

None.

## Threat Flags

None. The loader is the trust boundary the plan's threat model names. T-25-34 (VITEST gate identical to config.ts:6, plus the rails) and T-25-35 (explicit path, override:false, quiet) are mitigated as planned. T-25-36 is covered by the D-03 hold-back, the env matrix and AUD-DB-005.

## User Setup Required

None.

## Next Phase Readiness

- 25-16 switches the scripts to the loader. pause, resume, db-init, db-upgrade, capture-launch and deploy-honeypot-checker take `loadLegacyLogOrder`. preflight, audit-honeypot-checker, telegram-login and recover-sell-ladys take `load` (RESEARCH D-03 table). At that point dotenvSrcSkip's case (e) and the pause, resume and preflight sites move to the loader too.
- Deferred (deferred-items.md, open): three test comments and one inert `vi.mock('dotenv')` that still describe config or notifier loading `.env`. AUD-DB-005's `actualPlain` wording was kept as the plan required, and Phase 29 (OD-10) owns that claim.
- W3 continues with 25-16.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: src/env/loadEnv.ts, src/env/load.ts, src/env/loadLegacyLogOrder.ts, test/unit/env/loadEnv.test.ts, test/unit/env/fixtures/loadEnvProbe.ts
- FOUND (ancestors of HEAD): 2b1d3e92, 2c99f691, a9fbfb19
- Task 1 and Task 2 verify exit 0 as written; format:check, check:commits, check:vi-mock and check.ts --stage phase24 --through-wave D pass
