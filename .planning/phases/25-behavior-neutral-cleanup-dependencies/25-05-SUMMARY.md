---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 05
subsystem: testing
tags: [hardhat, fork-harness, rails, dotenv, isolation, typescript-ast, vitest]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "25-01 (wave 1 base this plan depends on)"
  - phase: 22-audit
    provides: "SAFE-02 fork rails (test/rails/setup-fork.cjs, rails state Symbol.for('crypto-snipe-bot.rails')), buildHardhatChildEnv, forkShellOnly guard"
provides:
  - "buildHardhatChildEnv returns no PRIVATE_KEY, DEPLOY_PRIVATE_KEY or ALCHEMY_URL key, whatever the parent sets"
  - "hardhat.config.ts loads dotenv only when the rails state is absent; forks from ETH_FORK_RPC_URL only"
  - "test/unit/hardhatConfigIsolation.test.ts: AST check of both config rules"
  - "forkShellOnly scan (a) exemption limited to a delete-only DROPPED_KEYS list"
affects: [25-08 gate (records AUD-TESTI-017 fixed), R11 contracts relocation (HH-01), Phase 30 AUD-CONTRACTS-001]

actuals:
  tokens: 5908
  tasks: 2
  commits: 2
plan_head_before: 4d1c1c8993fb8ce2536b4cdc583b0263874d1f52
plan_head_after: 1fb65810fa2cd6137d15c3b24e321edd123d9d55

tech-stack:
  added: []
  patterns:
    - "Config-level harness detection through the rails state symbol on globalThis (no marker env var, D-ROLLBACK)"
    - "Guard-scanner exemptions are structural and self-withdrawing (delete-only list), with self-check fixtures"

key-files:
  created:
    - test/unit/hardhatConfigIsolation.test.ts
  modified:
    - test/fork/helpers/hardhatChildEnv.ts
    - hardhat.config.ts
    - docs/TESTING.md
    - test/unit/rails/hardhatChildEnv.test.ts
    - test/unit/rails/forkShellOnly.test.ts

key-decisions:
  - "25-05: forkShellOnly scan (a) accepts the fallback variable name only as a string element of a top-level const DROPPED_KEYS = Object.freeze([...]) used solely as for-of delete <obj>[k]; any other use withdraws the exemption (Rule 3: the plan's required delete names the key the AC-17 guard bans)"
  - "25-05: the dotenv guard in hardhat.config.ts reads the existing rails state symbol, not a new marker env var (research option (a), D-ROLLBACK)"

patterns-established:
  - "Harness-only behavior in shared config keys off globalThis[Symbol.for('crypto-snipe-bot.rails')]"

requirements-completed: [HH-01]

coverage:
  - id: D1
    description: "The Hardhat child env holds no PRIVATE_KEY, DEPLOY_PRIVATE_KEY or ALCHEMY_URL even when the parent sets them; every other sentinel key stays; the fork rails inside a child are unchanged"
    requirement: "HH-01"
    verification:
      - kind: unit
        ref: "test/unit/rails/hardhatChildEnv.test.ts#AC-27: (a) holds no PRIVATE_KEY, DEPLOY_PRIVATE_KEY or ALCHEMY_URL whatever the parent sets"
        status: pass
      - kind: unit
        ref: "test/unit/rails/hardhatChildEnv.test.ts#AC-27: (a) contains every test/.env.test key except PRIVATE_KEY, DEPLOY_PRIVATE_KEY and ALCHEMY_URL"
        status: pass
      - kind: unit
        ref: "test/unit/rails/hardhatChildEnv.test.ts#(b) a child under the same preload has its .env read blocked and a sentinel private key"
        status: pass
    human_judgment: false
  - id: D2
    description: "hardhat.config.ts has no ALCHEMY_URL read, forks from ETH_FORK_RPC_URL only, and calls dotenv only inside a top-level if on the absent rails state"
    requirement: "HH-01"
    verification:
      - kind: unit
        ref: "test/unit/hardhatConfigIsolation.test.ts (3 AC-27 cases)"
        status: pass
      - kind: other
        ref: "grep -c ALCHEMY_URL hardhat.config.ts == 0; tsc --noEmit -p tsconfig.json exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "The AC-17 fork guard still bans every read of the fallback variable under test/fork; only a delete-only drop list is accepted"
    verification:
      - kind: unit
        ref: "test/unit/rails/forkShellOnly.test.ts#(a) and #(e) accepts the fallback name only in a delete-only DROPPED_KEYS list (AC-27)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A real Hardhat child launched by test/fork/setup.ts starts and forks with the reduced env (no dotenv, no fallback)"
    verification: []
    human_judgment: true
    rationale: "No Hardhat child is started in this plan (no real-network or fork run allowed outside the operator's fork run); the env and config are proven by unit and AST tests only. The next real fork run (operator, R11 relocation) exercises it."

duration: 5min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 05: Hardhat child isolation (AUD-TESTI-017) Summary

**Hardhat children now get an env with no PRIVATE_KEY, DEPLOY_PRIVATE_KEY or ALCHEMY_URL. hardhat.config.ts skips dotenv whenever the SAFE-02 rails state symbol is present and forks from ETH_FORK_RPC_URL only. A failing test commit came before the fix.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-09T07:41:14Z
- **Completed:** 2026-12-09T07:45:44Z
- **Tasks:** 2
- **Files modified:** 6 (1 created, 5 modified)

## Accomplishments

- `buildHardhatChildEnv` deletes the three secret-shaped keys after the sentinels are copied and before the shell keys and the rails preload are applied. A planted parent value for any of the three never reaches the child (R10 isolation, AC-27, P5).
- `hardhat.config.ts` wraps `dotenv.config()` in `if (!(globalThis as Record<symbol, unknown>)[Symbol.for('crypto-snipe-bot.rails')])` and forks with `url: process.env.ETH_FORK_RPC_URL || ''` and `enabled: !!process.env.ETH_FORK_RPC_URL`. The real-network entries are untouched (AUD-CONTRACTS-001 stays with Phase 30).
- New `test/unit/hardhatConfigIsolation.test.ts` checks both config rules with the TypeScript compiler API (Hardhat is never loaded). It covers dotenv namespace, default and named imports, `require('dotenv').config`, and `dotenv/*` side-effect imports.
- `docs/TESTING.md`: fork tests need `ETH_FORK_RPC_URL` from the shell, with no fallback.

## Task Commits

1. **Task 1 (tracer): RED, child env and config isolation tests fail today:** `7cbcde7f` (test)
2. **Task 2: GREEN, drop the three keys, remove the fallback, skip dotenv under the rails:** `1fb65810` (fix, ends `Fixes: AUD-TESTI-017`)

## TDD record

- **RED (`7cbcde7f`):** The plan's verify ran: inner exit 1, both files loaded, and its node check passed. All 5 failures were AC-27 tests, each failing on its planned assertion:
  - the config reads `ALCHEMY_URL` twice;
  - `forking.url` reads `['ETH_FORK_RPC_URL', 'ALCHEMY_URL']`;
  - `dotenv.config()` has no guard;
  - `PRIVATE_KEY` is present in the built env (both child-env cases).

  The second child-env case first checked that test/.env.test defines all three keys, which it does, so the absence check is not vacuous. All 4 untouched cases passed, case (b) among them. Semantic assessment: every failure is a target test failing on its planned assertion for the intended reason. No load, syntax or fixture faults. The project runs vitest with the JSON reporter; `gsd_run check tdd-red-evidence` was not run, because `workflow.tdd_mode` is false and this is not a `type: tdd` plan.
- **Tracer gate:** auto mode off, `human_verify_mode` end-of-phase, verify automated-only. The gate was satisfied by the RED run above, which used the exact committed content. It was not run a second time (plan Rules D-01: no added runs).
- **GREEN (`1fb65810`):** The three unit files pass (19/19). The `ALCHEMY_URL` count in hardhat.config.ts is 0, and the `Fixes: AUD-TESTI-017` line is present. Two checks of this change's own surface also passed: `test/unit/ethersV6ToolboxConfig.test.ts` (reads hardhat.config.ts, 12/12) and `tsc --noEmit -p tsconfig.json` (covers hardhat.config.ts, exit 0).
- **REFACTOR:** none.

## Files Created/Modified

- `test/unit/hardhatConfigIsolation.test.ts`: AST checks: no ALCHEMY_URL read; forking url/enabled read ETH_FORK_RPC_URL only; dotenv loads only inside a top-level `if (!globalThis[Symbol.for('crypto-snipe-bot.rails')])`
- `test/unit/rails/hardhatChildEnv.test.ts`: plants PRIVATE_KEY; case (a) flipped to absence of the three keys (AC-27 titles); cases (b) and (c) unchanged
- `test/fork/helpers/hardhatChildEnv.ts`: `DROPPED_KEYS` deleted from the built env; header updated (AC-27, no new env var, D-ROLLBACK)
- `hardhat.config.ts`: dotenv guarded by the rails state; fallback removed
- `docs/TESTING.md`: fork prerequisite sentence names ETH_FORK_RPC_URL only
- `test/unit/rails/forkShellOnly.test.ts`: scan (a) delete-only drop-list exemption plus self-check fixtures (deviation 1)

## Decisions Made

- The dotenv guard reads the existing rails state symbol (research option (a)) rather than adding a marker env var, keeping D-ROLLBACK ("no new env var").
- The forkShellOnly exemption is structural and withdraws itself, rather than file-scoped or string-concatenated. A concatenated name would have hidden the key from the guard instead of satisfying it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] forkShellOnly scan (a) rejected the plan's required delete list**
- **Found during:** Task 2 (GREEN run of `test/unit/rails/forkShellOnly.test.ts`)
- **Issue:** The AC-17 guard flags any identifier or string literal under test/fork that names the fallback variable. To delete that key, `buildHardhatChildEnv` has to name it, so case (a) failed with `test/fork/helpers/hardhatChildEnv.ts:36 string names the fallback variable`. The guard's purpose (no fork-project read of the fallback) is unaffected by a delete.
- **Fix:** `scanFallback` accepts a string naming the variable only when it is an element of a top-level `const DROPPED_KEYS = Object.freeze([...])` and every other reference to `DROPPED_KEYS` in the file is `for (const k of DROPPED_KEYS) delete <obj>[k]`. Any other use (a read via `process.env[DROPPED_KEYS[i]]`, a copy loop, a `let` list, a string outside the list) withdraws the exemption. New self-check case (e) pins the accepted shape and all four misuse shapes. Header comment updated.
- **Files modified:** test/unit/rails/forkShellOnly.test.ts (not in the plan's `files_modified`)
- **Verification:** forkShellOnly 10/10 including the new (e) case; the three plan files 19/19
- **Committed in:** `1fb65810` (part of the Task 2 fix commit)

---

**Total deviations:** 1 auto-fixed (1 blocking)
**Impact on plan:** Needed to land the plan's own delete without weakening AC-17. Every read of the fallback under test/fork is still refused. No scope creep.

## Issues Encountered

- The secret-read hook blocked a `cut -d= -f1 test/.env.test` used to list sentinel key names. It wasn't needed: the tests derive the key list from `readSentinels()`, and the plan does not edit that file (the precondition did not apply).

## Threat Surface

T-25-11, T-25-12 and T-25-13 are mitigated as planned. No new security surface was introduced: the change removes inputs from a child process and a config file.

## User Setup Required

None. An operator who ran `npx hardhat node` relying on ALCHEMY_URL from .env for an implicit mainnet fork must now pass ETH_FORK_RPC_URL from the shell. That is the intended T-25-13 change; no npm script runs Hardhat that way.

## Next Phase Readiness

- AC-27 holds before the R11 relocation (AC-30). AUD-TESTI-017 is fixed by `1fb65810`, to be recorded by gate plan 25-08.
- HH-01 is shared with the relocation plans; `requirements.ready-ids` marks it complete only after every declaring plan finishes.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: test/unit/hardhatConfigIsolation.test.ts, test/fork/helpers/hardhatChildEnv.ts, hardhat.config.ts
- FOUND: 7cbcde7f (test, RED), 1fb65810 (fix, GREEN); RED precedes GREEN
- Acceptance: three unit files pass; ALCHEMY_URL in hardhat.config.ts = 0; `Fixes: AUD-TESTI-017` on 1fb65810
- No stubs in created/modified files
