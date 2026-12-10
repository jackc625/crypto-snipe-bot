---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 16
subsystem: env-loading
tags: [clean-04, dotenv, env-first, d-03, d-11, ac-13, ac-15, scripts, log-level]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-15 shared loader: src/env/loadEnv.ts (loadEnvOnce), src/env/load.ts (plain), src/env/loadLegacyLogOrder.ts (holds LOG_LEVEL back); src/main.ts already imports the legacy variant first"
provides:
  - "The nine env-loading scripts import the shared loader as their first import with their D-03 variant; no script calls dotenv's loader itself"
  - "test/unit/env/entryEnvFirst.test.ts: ENV_ENTRIES (main + 9 scripts, variant pinned), ENV_FREE_SCRIPTS (24 scripts, one-line reason each), CONTRACTS_ENV_ENTRIES (the named D-11 exception), the scripts/ partition and the one-dotenv-loader-user rule"
  - "dotenvSrcSkip case (e): the pause/resume/preflight sites are replaced by the loader's gate; the loader's railed case stays (AC-15)"
affects: [25-20, 25-21, 26, 29, 30]

actuals:
  tokens: 7600
  tasks: 2
  commits: 4
plan_head_before: 17f543b4386d5c179773595b8e2b2e6295e1dabc
plan_head_after: b0cb46e12804dee5994ce908a7ecbb87d22b0206

tech-stack:
  added: []
  patterns:
    - "A script that loads .env starts with `import '../src/env/loadLegacyLogOrder';` (its logger read LOG_LEVEL before .env before Phase 25) or `import '../src/env/load';` (LOG_LEVEL honored, or no logger), followed by a short comment saying which and why"
    - "Every top-level scripts/*.ts is classified in entryEnvFirst.test.ts: an ENV_ENTRIES entry with its variant, or an ENV_FREE_SCRIPTS entry with its reason; a new script fails the test until it is classified"

key-files:
  created:
    - test/unit/env/entryEnvFirst.test.ts
  modified:
    - scripts/pause.ts
    - scripts/resume.ts
    - scripts/db-init.ts
    - scripts/db-upgrade.ts
    - scripts/capture-launch.ts
    - scripts/preflight.ts
    - scripts/audit-honeypot-checker.ts
    - scripts/telegram-login.ts
    - scripts/recover-sell-ladys.ts
    - test/unit/rails/dotenvSrcSkip.test.ts
    - scripts/fork-capture.ts
    - test/realpath/triage/fixtures/notifierFailedAlert.ts
    - test/unit/mevStrategies/inclusionReconciliationConfig.test.ts
    - test/unit/mevStrategies/gasMultiplier.test.ts
    - test/unit/mevStrategies/inclusionReconciliation.test.ts
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md

key-decisions:
  - "D-11 named exception, recorded in CONTRACTS_ENV_ENTRIES: contracts/hardhat.config.ts and contracts/scripts/deploy-honeypot-checker.ts keep their own dotenv call and read the root .env by explicit path. The shared loader resolves .env from the cwd, which is contracts/ for both; the package is standalone, not a workspace (D-07/SPEC). The deploy script keeps today's order (logger first, so .env's LOG_LEVEL stays ignored, D-03). The test asserts they are exactly the dotenv callers under contracts/ and that each passes a `path`. Phase 30 owns the deploy-key path (AUD-CONTRACTS-001)"
  - "dotenvSrcSkip case (e) now checks the route statically (each of pause, resume and preflight names no dotenv, and its first statement is a side-effect import of a module whose top level calls loadEnvOnce) and keeps one railed child: the loader probe with VITEST set, zero read attempts. The (c) and (d) cases still run the three scripts as railed children with and without VITEST, so the real-path proof that they reach the loader's gate is kept"
  - "entryEnvFirst (b) checks the transitive import closure of each env-free script (static, require and dynamic import), not just its own imports. A script that pulled in an entry point or a loader module through another file would fail. deliberate-buy is env-free: it starts src/main.ts as a child process, and main loads .env itself"
  - "entryEnvFirst (d) flags any dotenv require or import it cannot follow, so an unusual spelling fails instead of passing. dotenv's parse (nac01-exact-value-check) is the only allowed non-loader use"

patterns-established:
  - "Entry tables name entry points by path (they are the operator's commands and the D-11 record). Loader modules are found by behavior (the loadEnvOnce export, the top-level call), never by file name"

requirements-completed: [CLEAN-04]

coverage:
  - id: D1
    description: "The nine env-loading scripts import the shared loader first with their D-03 variant (legacy for pause, resume, db-init, db-upgrade and capture-launch; plain for preflight, audit-honeypot-checker, telegram-login and recover-sell-ladys); their own tests pass"
    requirement: CLEAN-04
    verification:
      - kind: integration
        ref: "Task 1 <automated> as written: first-import check for all nine, then pauseCli + preflightCli + dbInit + dbUpgrade (4 files, 38/38) -> VERIFY_EXIT=0"
        status: pass
      - kind: integration
        ref: "test/realpath/preflightKeys.test.ts (5/5; proof-pinned test of preflight's module set, run once)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-13 / D-11: the entry table, the env-free list with reasons, the scripts/ partition, the single dotenv-loader user in src/ and scripts/, and the named contracts exception"
    requirement: CLEAN-04
    verification:
      - kind: unit
        ref: "test/unit/env/entryEnvFirst.test.ts (6/6)"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-15: the real .env is never loaded under tests; the rails dotenv probe passes with the script sites switched to the loader's gate"
    requirement: CLEAN-04
    verification:
      - kind: unit
        ref: "Task 2 <automated> as written: entryEnvFirst + dotenvSrcSkip (2 files, 19/19), git grep: only src/env/loadEnv.ts names dotenv's loader in src/ and scripts/ (red-proof-conversions' historical strings excepted), contracts callers exactly the two named files -> VERIFY_EXIT=0"
        status: pass
    human_judgment: false
  - id: D4
    description: "No recording or proof chain changed; gate tools green"
    verification:
      - kind: other
        ref: "check.ts --stage phase24 --through-wave D RESULT PASS fail=0 pending=0 (at da7af396 and at b0cb46e1); check:commits RESULT PASS 0 violations; check:vi-mock 0 violations; format:check pass; tsc root 0; git status test/realpath/recordings clean"
        status: pass
    human_judgment: false

duration: 26min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 16: Env-Loading Scripts Load .env First, Through the One Loader (D-11) Summary

**The nine scripts that load .env now do it with their first import, through the shared loader. pause, resume, db-init, db-upgrade and capture-launch use `loadLegacyLogOrder`, so .env's LOG_LEVEL stays ignored as before. preflight, audit-honeypot-checker, telegram-login and recover-sell-ladys use `load`. No script calls dotenv's loader itself any more. A new AST test pins that table, lists the other 24 top-level scripts as env-free with a reason each, fails on any unclassified script, and records the contracts package's two dotenv callers as the one named exception.**

## Performance

- **Duration:** about 26 min
- **Started:** 2026-12-09T20:01:45Z
- **Completed:** 2026-12-09T20:28Z
- **Tasks:** 2 (plus one own-error fix commit and one inline cleanup commit)
- **Files modified:** 16 (1 created, 15 changed)

## Accomplishments

- **Scripts (Task 1, da7af396):** each of the nine scripts now starts with its loader variant, and its own dotenv import, call and comment are gone. A short comment under the import says which variant it is and why. preflight's header now says stage 1 imports "only the env loader and envNumber". db-init and db-upgrade note that .env now loads before `assertRuntime()`, which reads no env.
- **Side changes named in the commit body:** capture-launch, telegram-login, recover-sell-ladys and audit-honeypot-checker called dotenv without a gate, so through the loader they now skip .env under VITEST. Only test processes see this, and the rails block .env there anyway. db-upgrade's backup-state and sha256 children inherit `process.env`, so a held-back LOG_LEVEL no longer reaches them. Neither child loads a logger (backup-state imports nothing from src/, and the sha256 child is an inline script), so nothing observable changes.
- **Output change not named in the commit body (code review WR-30, recorded 2026-12-10):** before da7af396, preflight, pause, resume, db-init, capture-launch, telegram-login and recover-sell-ladys called `dotenv.config()` with no `quiet` option, and audit-honeypot-checker used `import 'dotenv/config'`. dotenv 17.2.0 then wrote `[dotenv@17.2.0] injecting env (N) from .env (tip: ...)` to stdout on every run. The shared loader passes `quiet: true`, so all eight now print nothing on load; `npm run preflight -- --json` now starts with JSON. Whether to bring a key-count line back (on stderr) is an operator ruling listed in 25-REVIEW-FIX.md.
- **AC-13 / D-11 test (Task 2, bfd7a060):** `test/unit/env/entryEnvFirst.test.ts` holds `ENV_ENTRIES`, `ENV_FREE_SCRIPTS` and `CONTRACTS_ENV_ENTRIES`. It finds the loader by its `loadEnvOnce` export and the two entry modules by their top-level call (knip stays at zero, because nothing new is exported). It checks:
  - (a) each of the ten entries has its variant as its very first statement, a side-effect import, and no other module imports a variant;
  - (b) each env-free script has a one-line reason, and its transitive import closure holds no loader module and no `dotenv/config`;
  - (c) every top-level `scripts/*.ts` is in exactly one list;
  - (d) in src/ and scripts/, only the loader uses dotenv's loader (parse is allowed);
  - (e) exactly the two contracts files use dotenv's loader under contracts/, and each passes an explicit `path`.
- **Rails probe (Task 2):** dotenvSrcSkip case (e) replaces the three script sites with the loader's gate and keeps the loader's railed case (AC-15). Cases (c) and (d) still run pause, resume and preflight as railed children.
- **Named D-11 exception:** `contracts/hardhat.config.ts` and `contracts/scripts/deploy-honeypot-checker.ts` keep their own dotenv call. They read the root `.env` by explicit path, because the shared loader resolves `.env` from the cwd (contracts/). The deploy script keeps today's order (logger first, LOG_LEVEL held back by order, D-03). The test fails on any other dotenv caller under contracts/. Phase 30 owns the deploy-key path (AUD-CONTRACTS-001).

## Task Commits

1. **Task 1 (tracer): the nine env-loading scripts import the loader first:** `da7af396` (refactor)
2. **Own-error fix: audit-honeypot-checker comment no longer quotes the old import:** `da8930f5` (refactor)
3. **Task 2: the AC-13 / D-11 test and the rails probe's script sites:** `bfd7a060` (test)
4. **Inline cleanup of the 25-15 deferred item (stale dotenv comments, inert mock):** `b0cb46e1` (refactor)

Tracer gate: not auto mode, human_verify_mode end-of-phase, and the verify is automated only. The Task 1 verify ran green on the final content of the committed files (VERIFY_EXIT=0) before Task 2 started. No checkpoint.

## Files Created/Modified

- `scripts/{pause,resume,db-init,db-upgrade,capture-launch}.ts`: first import `../src/env/loadLegacyLogOrder`
- `scripts/{preflight,audit-honeypot-checker,telegram-login,recover-sell-ladys}.ts`: first import `../src/env/load`
- `test/unit/env/entryEnvFirst.test.ts`: new, the AC-13 / D-11 test
- `test/unit/rails/dotenvSrcSkip.test.ts`: case (e) uses the loader's gate; header and (d) comment updated
- `scripts/fork-capture.ts`, `test/realpath/triage/fixtures/notifierFailedAlert.ts`, `test/unit/mevStrategies/{gasMultiplier,inclusionReconciliation}.test.ts`: stale "config/notifier/dotenv loads .env" comments rewritten
- `test/unit/mevStrategies/inclusionReconciliationConfig.test.ts`: inert `vi.mock('dotenv')` removed
- `deferred-items.md`: the 25-15 item marked resolved

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Own error, caught by the Task 2 verify] Task 1 comment named dotenv's config entry by its module path**
- **Found during:** Task 2 verify (first run: both test files passed 19/19, but the `git grep` step listed `scripts/audit-honeypot-checker.ts`)
- **Issue:** the new comment quoted the old import as `` `import 'dotenv/config'` ``. A text search for dotenv's loader then counts the file. The AST rule (d) correctly ignored it, because it is a comment.
- **Fix:** the comment now describes the old import in words. Comment only.
- **Verification:** Task 2 verify re-run as written: VERIFY_EXIT=0.
- **Committed in:** da8930f5

**2. [Rule 2 - Inline small finding, operator preference] 25-15 deferred item resolved here**
- **Issue:** 25-15 left one open item naming 25-16 as candidate owner: four test comments that still said config, the notifier or "dotenv at import" load .env, plus one inert `vi.mock('dotenv')`. scripts/fork-capture.ts's header made the same stale claim.
- **Fix:** the comments now state the loader-era facts, and the mock is removed (config no longer imports dotenv, so it replaced nothing). None of the files is in a proof record. The AUD-DB-005 `actualPlain` wording stays with Phase 29 (OD-10), as 25-15 recorded.
- **Verification:** the three mevStrategies files 54/54; check.ts --stage phase24 --through-wave D PASS at b0cb46e1 (a triage fixture was touched, so it was run as a precaution); check:vi-mock 0 violations.
- **Committed in:** b0cb46e1

**3. [Rule 2 - Scope check] Extra checks run once (not in the plan's verify)**
- `test/realpath/preflightKeys.test.ts` (5/5) was run once, because it is the proof-pinned test of which modules a preflight run loads, and the loader adds two modules (its forbidden list names neither). The gate tools touched by this change were also run: check.ts --stage phase24 --through-wave D PASS (twice), check:commits PASS, check:vi-mock 0, full-scope format:check pass, and tsc root 0.

---

**Total deviations:** 3 (1 self-caught comment error, 1 inline resolution of a deferred item, 1 extra-checks note)
**Impact on plan:** no scope change and no behavior change. No recording changed, and no assertion was loosened.

## Issues Encountered

- **D-STOP-THE-LINE check:** `git status -- test/realpath/recordings` is clean, check:commits shows 0 violations, and check.ts passes. What each script sees at load time is unchanged, per the D-03 table: LOG_LEVEL is held back exactly where it was ignored before, and every other key reaches the same modules with the same value, because the shell still wins and nothing read env before the old first load. The scripts' stdout no longer carries dotenv 17's banner (the loader passes `quiet: true`). That banner is not on any decision trace.
- Four scripts were changed without being run, because they reach real networks or sign: capture-launch, telegram-login, recover-sell-ladys and audit-honeypot-checker. Each change only removes the dotenv import and call and adds a side-effect import. grep confirms they hold no remaining `dotenv` identifier, and entryEnvFirst (a) checks their first statement.
- CLEAN-04 is not marked complete in REQUIREMENTS.md: `requirements.ready-ids` reports it blocked, because later Phase 25 plans also declare it and have no SUMMARY yet.

## Known Stubs

None.

## Threat Flags

None. T-25-37 is mitigated as planned: entryEnvFirst (b) fails if an env-free script reaches a loader module, and (c) fails on any unclassified script. T-25-38 is mitigated: the plain variant is pinned for preflight in ENV_ENTRIES. T-25-66 is accepted as planned: CONTRACTS_ENV_ENTRIES names exactly the two files, and a new dotenv caller under contracts/ fails (e).

## User Setup Required

None.

## Next Phase Readiness

- R5's env part is complete for src/ and scripts/. The single dotenv loader user is src/env/loadEnv.ts, plus the named contracts exception.
- 25-20 (knip at zero): entryEnvFirst exports nothing. The loader modules' only consumers are the entry points' side-effect imports.
- scripts/red-proof-conversions.ts still holds the historical dotenv-gate mutant rows and the preflight `import * as dotenv` find string. No test runs that script, and its stale strings stay with Phase 29 HYG-03 (existing open item).

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: test/unit/env/entryEnvFirst.test.ts; all nine scripts start with their loader variant
- FOUND (ancestors of HEAD): da7af396, da8930f5, bfd7a060, b0cb46e1
- Task 1 and Task 2 verify exit 0 as written; check.ts phase24 through D, check:commits, check:vi-mock, format:check and tsc root pass
