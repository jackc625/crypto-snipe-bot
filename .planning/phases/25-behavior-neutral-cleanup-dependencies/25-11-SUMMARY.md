---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 11
subsystem: testing
tags: [env, dotenv, env-example, typescript-ast, rails, sync-test]

requires:
  - phase: 25-09
    provides: "contracts/hardhat.config.ts and contracts/scripts/deploy-honeypot-checker.ts as the contracts package's config and deploy script (both scanned)"
  - phase: 25-10
    provides: "root rewired to the contracts package; ETH_FORK_RPC_URL as the only fork URL key"
provides:
  - "test/unit/envExampleReadSync.test.ts: two-way sync between the env keys code reads (src/, scripts/, contracts config and scripts) and .env.example, the D-ENV-EXAMPLE description/default rule, and the test/.env.test lock-step rule, each proven on an inline fixture"
  - "test/helpers/testOnlyEnvKeys.ts: TEST_ONLY_KEYS (ALLOW_REAL_MAINNET, TEST_WALLET_PRIVATE_KEY), key -> reason"
  - ".env.example listing exactly the read keys (NODE_ENV added; 7 unread keys removed), every key with a one-line description and a default or a no-default reason"
  - "test/rails/core.cjs exports ESSENTIAL_ENV_KEYS (the lock-step rule leaves NODE_ENV out of test/.env.test)"
affects: [25-13, 25-26, phase-27, phase-29, phase-31]

actuals:
  tokens: 17000
  tasks: 2
  commits: 2
plan_head_before: d7fe6f403dde35333a06a34dd3a67796d0d7f9b0
plan_head_after: 144c019d56b5e5233d86ac955ce13a91aeeaa4f7

tech-stack:
  added: []
  patterns:
    - "Env read discovery by TypeScript AST plus a checker program over loadRepoModules' source files: literal and alias reads, `${prefix}_X` chain templates expanded over ETH/BSC/BASE/ARB, and computed keys resolved through consts, for-of and array-callback bindings, Object.keys/entries, object-literal members, guarded registry entries and function parameters via their call sites"
    - "Every exception list in the sync test (NOT_SETTINGS, UNRESOLVED_READS) is stale-checked, and each entry carries a reason of at least 5 words"
    - "A real-file check runs its inline fixture first in the same test, so a real-file failure comes from a check that has just shown it can fail"

key-files:
  created:
    - test/unit/envExampleReadSync.test.ts
    - test/helpers/testOnlyEnvKeys.ts
  modified:
    - .env.example
    - test/.env.test
    - test/unit/rails/envExampleSync.test.ts
    - test/unit/rails/envSentinel.test.ts
    - test/rails/core.cjs
    - test/rails/selfcheck.cjs

key-decisions:
  - "25-11: test/.env.test keys = .env.example keys less the rails' essential keys (core.cjs ESSENTIAL_ENV_KEYS; NODE_ENV, which applyEnv refuses from test/.env.test) plus TEST_ONLY_KEYS; envExampleSync.test.ts, envExampleReadSync.test.ts and the plain-Node rails selfcheck all check this one rule"
  - "25-11: a REQUIRED_ENV_VARS entry counts as read only when its guard lets the read run (`spec.required && !process.env[spec.name]`), so MEV_SELL_COINBASE_BRIBE_ENABLED and MEV_BUY_COINBASE_BRIBE_ENABLED (required: false, read nowhere) left .env.example and test/.env.test; their registry entries stay under AUD-DB-016"
  - "25-11: OS, CI and test-runner keys (PATH, SystemRoot, TEMP, OneDrive*, VITEST, CI and others) and the red-proof CSB_MUTANT_SPEC channel are NOT_SETTINGS, never listed in .env.example; DELETED_ENV_KEYS keys are read only to warn and must not be listed"
  - "25-11: a `your_...` / YOUR_KEY placeholder is not a default: such a key's description must say `no default` (a secret or a required URL)"

patterns-established:
  - "Env-key sync: add a key the code reads to .env.example with a one-line description and a `(default: ...)` clause or a `no default` reason; a key only tests read goes in test/.env.test and TEST_ONLY_KEYS"

requirements-completed: [CLEAN-04]

coverage:
  - id: D1
    description: "The two-way sync test: every read key is listed and every listed key is read, shown able to fail on fixtures (AC-25)"
    requirement: "CLEAN-04"
    verification:
      - kind: unit
        ref: "test/unit/envExampleReadSync.test.ts (8 tests; RED at 3189cb24 naming NODE_ENV and 7 unread keys, GREEN at 144c019d)"
        status: pass
    human_judgment: false
  - id: D2
    description: ".env.example lists every key read in src/, scripts/, contracts/hardhat.config.ts and contracts/scripts/*.ts, incl. ETH_FORK_RPC_URL, NODE_ENV and DEPLOY_PRIVATE_KEY, templated per-chain keys over ETH/BSC/BASE/ARB, each with a description and a default or no-default reason (AC-24)"
    requirement: "CLEAN-04"
    verification:
      - kind: unit
        ref: "test/unit/envExampleReadSync.test.ts + test/unit/envExampleSpecs.test.ts + test/unit/chainRegistry/antiRugConfig.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "test/.env.test stays in lock-step: .env.example keys less the rails essential keys plus TEST_ONLY_KEYS"
    requirement: "CLEAN-04"
    verification:
      - kind: unit
        ref: "test/unit/rails/envExampleSync.test.ts + test/unit/rails/envSentinel.test.ts"
        status: pass
      - kind: other
        ref: "node --require ./test/rails/preload.cjs test/rails/selfcheck.cjs (12/12 PASS)"
        status: pass
    human_judgment: false
  - id: D4
    description: "No value from the real .env appears in .env.example (AC-65 / P11)"
    requirement: "CLEAN-04"
    verification: []
    human_judgment: true
    rationale: "P11 is a judgment prohibition: a mechanical check would have to read the real .env, which P12 forbids. The executor never read the real .env; every default was taken from the code (chainRegistry, config.ts, auth.ts, capture-launch.ts, the Hardhat config) or kept from the previous .env.example text."

duration: 14min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 11: .env.example two-way sync Summary

**.env.example now lists exactly the env keys the code reads (NODE_ENV added, seven unread keys removed, 54 description and default gaps closed), enforced by an AST-based two-way sync test that is proven on inline fixtures**

## Performance

- **Duration:** 14 min, measured from the recorded start (the read-first context work came before it)
- **Started:** 2026-12-09T17:34:45Z
- **Completed:** 2026-12-09T17:49:33Z
- **Tasks:** 2
- **Files modified:** 8 (2 created, 6 modified)

## Accomplishments

- `test/unit/envExampleReadSync.test.ts` finds every env read in src/**, scripts/*.ts, contracts/hardhat.config.ts and contracts/scripts/*.ts through the TypeScript AST. It covers literal and alias reads (`env` parameters defaulting to process.env or typed NodeJS.ProcessEnv), chain templates, env-helper call sites (readEnvNumber, readChainEnvSetting and the others with the literal keys their callers pass), the iterated spec tables, and the guarded REQUIRED_ENV_VARS loop. It asserts both directions on the real files, the description/default rule, and the test/.env.test lock-step. Only three computed reads stay unresolved, each named with a reason and stale-checked.
- At 3189cb24 (Task 1) the test failed on the real files exactly as research predicted: NODE_ENV was read but not listed; ALLOW_REAL_MAINNET, BSCSCAN/BASESCAN/ARBISCAN_API_KEY, MEV_SELL/BUY_COINBASE_BRIBE_ENABLED and TEST_WALLET_PRIVATE_KEY were listed but read nowhere; 54 description or default gaps; the lock-step was broken by the two test-only keys. Every fixture assertion passed, and the four failures were all at the real-file assertions.
- At 144c019d (Task 2) `.env.example` and `test/.env.test` are in sync. All three plan tests pass (24/24), and so do the other readers of the two files (envSentinel, antiRugConfig, envNumberScan, envNumber: 90/90; realpath AUD-ROOT-012 and recordingsGuard: 15/15) and the plain-Node rails selfcheck (12/12).

## Task Commits

1. **Task 1 (tracer): the two-way sync test, shown able to fail** - `3189cb24` (test)
2. **Task 2: sync .env.example and test/.env.test** - `144c019d` (chore, ends `Fixes: AUD-ROOT-004`)

Tracer feedback gate: the run was interactive and the mode end-of-phase, and the tracer's `<verify>` is automated only. The verify was re-run and passed (inner run exit 1, output names NODE_ENV and the fixture cases), so the plan went on to Task 2 with no checkpoint.

## Files Created/Modified

- `test/unit/envExampleReadSync.test.ts` - the sync test (scan, env-file rules, lock-step, fixtures)
- `test/helpers/testOnlyEnvKeys.ts` - TEST_ONLY_KEYS with one-line reasons
- `.env.example` - NODE_ENV added; 7 keys removed; descriptions and defaults completed; CAPTURE_ARCHIVE_RPC_URL's fallback order corrected to the code's
- `test/.env.test` - 5 unread keys removed; header states the new lock-step rule; ALLOW_REAL_MAINNET and TEST_WALLET_PRIVATE_KEY kept as test-only
- `test/unit/rails/envExampleSync.test.ts` - "exactly the same key set" became "example keys less the rails essential keys plus TEST_ONLY_KEYS"
- `test/unit/rails/envSentinel.test.ts` - the value comparison skips the rails essential keys (NODE_ENV)
- `test/rails/core.cjs` - exports ESSENTIAL_ENV_KEYS
- `test/rails/selfcheck.cjs` - check 2 uses the same lock-step rule (reads the test-only keys from testOnlyEnvKeys.ts as text, since it runs under plain Node)

## Decisions Made

- The lock-step rule leaves out the rails' essential keys, which the rails own: core.cjs `applyEnv` throws when test/.env.test sets NODE_ENV, so the plan's literal ".env.example keys plus TEST_ONLY_KEYS" cannot hold once NODE_ENV is listed.
- REQUIRED_ENV_VARS counts as read only behind its `spec.required &&` guard, which matches what the code does. So the two bribe flags are unread and were removed. AUD-ROOT-004 and the registry's own descriptions ("read NOWHERE") say the same.
- NOT_SETTINGS lists 20 keys with reasons (OS folder and path keys, OneDrive folders, VITEST, CI, CSB_MUTANT_SPEC). DELETED_ENV_KEYS keys are excluded, and the test asserts that none of them is listed.
- Placeholder values (`your_...`, `YOUR_KEY`) count as no default, so the secrets and required URLs now say `no default: a secret` / `a required URL`.
- NODE_ENV is documented as `NODE_ENV=` (empty, so it behaves as unset) with "(default: unset = not production)": `production` gives the login cookie the Secure flag, so set it only over https.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The lock-step rule had to leave out NODE_ENV**
- **Found during:** Task 1 design (test/rails/core.cjs `applyEnv`, `ESSENTIAL_ENV_KEYS`)
- **Issue:** NODE_ENV must be listed in .env.example (AC-24), but the rails refuse a test/.env.test that sets it. Under the plan's literal rule, test/.env.test could never match.
- **Fix:** core.cjs exports ESSENTIAL_ENV_KEYS (one added export, no behavior change), and the lock-step rule is "example keys less essential keys plus TEST_ONLY_KEYS".
- **Files modified:** test/rails/core.cjs
- **Verification:** envExampleSync 4/4; envExampleReadSync lock-step test passes; rails selfcheck 12/12
- **Committed in:** 3189cb24

**2. [Rule 3 - Blocking] Two more exact key-set checks outside the plan's file list**
- **Found during:** Task 2
- **Issue:** `test/rails/selfcheck.cjs` check 2 required identical key sets. `test/unit/rails/envSentinel.test.ts` compared every .env.example key's process.env value with test/.env.test, and under Vitest NODE_ENV is `test`.
- **Fix:** both use the same lock-step rule and skip the essential keys.
- **Files modified:** test/rails/selfcheck.cjs, test/unit/rails/envSentinel.test.ts
- **Verification:** selfcheck 12/12 PASS; envSentinel passes
- **Committed in:** 144c019d

**3. [Rule 3 - Blocking] testOnlyEnvKeys.ts created in Task 1, not Task 2**
- **Found during:** Task 1
- **Issue:** Task 1's lock-step assertion imports TEST_ONLY_KEYS. Without the module the whole test file fails to load and no fixture case runs.
- **Fix:** the helper was created with Task 1's commit and is unchanged in Task 2.
- **Committed in:** 3189cb24

**4. [Rule 2 - Correctness] Named exception lists the plan did not spell out**
- **Found during:** Task 1
- **Issue:** Scripts read OS and test-runner keys (PATH, SystemRoot, TEMP, VITEST, CI...) and a red-proof channel. collectEnvProblems reads DELETED_ENV_KEYS only to warn. Three computed reads (two in collectEnvProblems, one save/restore in check-recordings-compared's withProcess) cannot be resolved from the AST. Without named exceptions, the "read implies listed" direction would require OS keys in .env.example.
- **Fix:** NOT_SETTINGS (20 keys), the DELETED_ENV_KEYS exclusion (found by symbol), and UNRESOLVED_READS (3 entries, keyed by function + expression). Each list is stale-checked and each entry has a reason.
- **Committed in:** 3189cb24

**5. [Rule 3 - Blocking] Fixture checks folded into the real-file tests**
- **Found during:** Task 1 verify
- **Issue:** Vitest's default reporter printed only failed tests, so the passing fixture cases never showed up and the verify's `grep -q 'fixture'` failed.
- **Fix:** each real-file test runs its fixture assertion first and is named "(fixture case first, then the real files)". The scan-behavior fixture test stays separate. The four RED failures were confirmed to be at the real-file assertions.
- **Committed in:** 3189cb24

**6. [Rule 1 - Bug] CAPTURE_ARCHIVE_RPC_URL's description named the wrong fallback**
- **Found during:** Task 2
- **Issue:** It said the key "falls back to ALCHEMY_URL". scripts/capture-launch.ts actually tries CAPTURE_ARCHIVE_RPC_URL, then ETH_FORK_RPC_URL, then ETH_RPC_URL, then ALCHEMY_URL.
- **Fix:** the description now states the code's order as its default.
- **Committed in:** 144c019d

---

**Total deviations:** 6 auto-fixed (4 blocking, 1 correctness, 1 bug)
**Impact on plan:** All needed for the plan's rules to hold on the real rails and the real code. src/ is unchanged, and no recording, Ignition record or contract changed.

## Issues Encountered

- The removed keys (the three explorer keys and the two bribe flags) are no longer in the rails' scrub set, so a developer shell that sets one would pass it into a test process. No code reads any of them (T-25-27 accepted this in the plan: the scrub set is example keys plus sentinel keys). The bribe flags still match the rails' `MEV_` scrub prefix.
- MEV_SELL/BUY_COINBASE_BRIBE_ENABLED stay registered in src/config.ts REQUIRED_ENV_VARS as `required: false` entries that nothing reads. AUD-DB-016 ("some registered keys are read nowhere") already covers this, so no new item was filed. preflight's DELETED_ENV_KEYS does not warn when an old .env still sets them. Adding that warning would change behavior, which this phase does not do.

## Known Stubs

None.

## User Setup Required

None. The operator's real .env is unchanged. Keys removed from .env.example were read by nothing, so leaving them in .env has no effect.

## Next Phase Readiness

- AUD-ROOT-004 carries its `Fixes:` line in 144c019d. 25-13's gate records it as fixed.
- Phase 27 file moves will not break the test: it finds modules by directory walk and resolves imports by symbol. A new env read that is unresolvable fails it with file:line.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: test/unit/envExampleReadSync.test.ts, test/helpers/testOnlyEnvKeys.ts, this SUMMARY
- FOUND: commits 3189cb24 and 144c019d on HEAD
- Acceptance re-run: `NODE_ENV=` lines in .env.example = 1; the three env-file tests 24/24; Task 2 verify exit 0 (Fixes: AUD-ROOT-004 found at 144c019d)
