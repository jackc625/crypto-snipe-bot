---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 10
subsystem: infra
tags: [hardhat, contracts-package, ignition, fork-harness, ci, slither, mythril, npm, deps-prune]

requires:
  - phase: 25-09
    provides: "contracts/ as a standalone Hardhat 2.26.0 package holding the sources, fixtures, config, Ignition module, Ignition record and deploy script"
  - phase: 25-05
    provides: "buildHardhatChildEnv without the three secret-shaped keys; rails-state guard around the config's dotenv call"
  - phase: 25-06
    provides: "fork harness fail-fast on a missing ETH_FORK_RPC_URL (test/unit/forkHarnessGuards.test.ts)"
provides:
  - "fork harness (test/fork/setup.ts) compiles and starts the hardhat node with cwd contracts/; every fork-harness artifact read points into contracts/artifacts/"
  - "every reader of the Ignition record (backup-state, tempRepo, honeypotDeploy, three realpath readers) uses contracts/ignition/deployments"
  - "root package.json and lock with no Hardhat-family package (18 removed, DEPS-04); root tsconfig types [node], include src only"
  - "CI hardhat-compile / slither / mythril jobs install and work inside contracts/"
  - "operator docs and the preflight remediation text give cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts <chain>"
affects: [25-13, 25-23, 25-24, 25-25, 25-26, phase-30]

actuals:
  tokens: 80700
  tasks: 3
  commits: 3
plan_head_before: a164f084b6b768cf70fca7552f3f426308aa55b7
plan_head_after: 6e01dd297452156e20a8a1e607266e63815e3d35

tech-stack:
  added: []
  patterns:
    - "Root code reaches the contracts package only through files on disk (artifacts, the Ignition record, child-process cwd), never through an import; the Vitest main-process closure scan now fails on any import into contracts/"
    - "CI contracts jobs: npm ci with working-directory contracts, setup-node cache-dependency-path contracts/package-lock.json, reports written to the root reports/ via ../reports"

key-files:
  created: []
  modified:
    - test/fork/setup.ts
    - test/fork/phase24/forkKit.ts
    - test/unit/rails/hardhatChildEnv.test.ts
    - test/unit/rails/forkShellOnly.test.ts
    - test/unit/hardhatConfigIsolation.test.ts
    - scripts/backup-state.ts
    - test/integration/fixtures/tempRepo.ts
    - test/unit/ethersV6ToolboxConfig.test.ts
    - src/preflight.ts
    - package.json
    - package-lock.json
    - tsconfig.json
    - eslint.config.mjs
    - .github/workflows/test.yml
    - README.md
    - docs/operations/going-live.md
    - docs/CONFIGURATION.md
    - docs/DEVELOPMENT.md

key-decisions:
  - "25-10: the root keeps no Hardhat-family package; @openzeppelin/contracts, the 8 @nomicfoundation packages, hardhat, @typechain/*, typechain, chai, @types/chai, @types/mocha, hardhat-gas-reporter and solidity-coverage live only in contracts/ (DEPS-04, OD-1). The root lock was rewritten with npm 11.21.3: 463 entries removed, none added or changed"
  - "25-10: the Hardhat fork RPC cache (cache/hardhat-network-fork, 12,362 files, gitignored) moved to contracts/cache/ instead of being deleted, so the operator's 25-26 fork run starting Hardhat from contracts/ uses the same cached responses the pre-move root runs used; the rest of root cache/, artifacts/ and typechain-types/ was deleted (D-ROLLBACK)"
  - "25-10: the mythril CI job installs twice (root for the ts-node severity gate, contracts/ for OpenZeppelin) and caches on both lockfiles; hardhat-compile and slither install only contracts/"

patterns-established:
  - "A Vitest main-process import that resolves into contracts/ is a closure-scan finding (forkShellOnly.test.ts, self-checked)"

requirements-completed: [HH-01, DEPS-04]

coverage:
  - id: D1
    description: "Fork harness runs Hardhat from contracts/ (compile and node both with cwd contracts/, env buildHardhatChildEnv) and every fork-harness artifact read (10: HoneypotChecker x6, Honeypot fixture x2, RugPull fixture, FakeToken x2 incl. forkKit path.join) points into contracts/artifacts/ (AC-37 code part)"
    requirement: HH-01
    verification:
      - kind: unit
        ref: "test/unit/rails/hardhatChildEnv.test.ts#(d) the compile and the node launch both run with cwd contracts/"
        status: pass
      - kind: unit
        ref: "test/unit/rails/forkShellOnly.test.ts, test/unit/hardhatConfigIsolation.test.ts, test/unit/forkHarnessGuards.test.ts (34 tests across the 4 files)"
        status: pass
      - kind: other
        ref: "Task 1 <automated>: git grep for root build-output reads over test/ scripts/ src/ prints nothing"
        status: pass
      - kind: other
        ref: "npm run test:fork with ETH_FORK_RPC_URL unset: exit 1, Error names ETH_FORK_RPC_URL, rails ledger empty (no Hardhat spawn)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The live fork run spawning Hardhat from the package (AC-37 live half)"
    requirement: HH-01
    verification: []
    human_judgment: true
    rationale: "Needs the operator's archive RPC URL and a real npm run test:fork; owned by the operator run in plan 25-26"
  - id: D3
    description: "AC-36: every reader of the Ignition record uses contracts/ignition/deployments; no old-path reader outside contracts/, .planning/, docs/; no root hardhat.config.ts, ignition/, artifacts/, cache/ or typechain-types/; backup-state --self-check passes and the pre-move archive 2026-12-08-2 still verifies (A8)"
    requirement: HH-01
    verification:
      - kind: other
        ref: "Task 2 <automated> (backup-state --self-check 15/15; --verify 2026-12-08-2 VERIFY OK 17 entries; old-path grep empty; old paths absent)"
        status: pass
      - kind: integration
        ref: "test/integration/dbUpgrade.test.ts, test/integration/honeypotDeploy.eth.test.ts, test/integration/backupState.test.ts"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-002.test.ts, AUD-TX-003.test.ts, AUD-DB-034, AUD-DB-043, AUD-SCRIPTS-016, AUD-SCRIPTS-020"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-33 / DEPS-04 / AC-39 part: root package.json lists no hardhat, @nomicfoundation/*, @typechain/*, typechain, chai, @types/chai, @types/mocha, hardhat-gas-reporter, solidity-coverage or @openzeppelin/contracts; npm ls hardhat shows no entry; no src/ file imports from contracts/; tsc --noEmit passes for tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json"
    requirement: DEPS-04
    verification:
      - kind: other
        ref: "Task 2 <automated> package filter, src import grep; npx npm@11.21.3 ls hardhat --json (no dependencies key)"
        status: pass
      - kind: unit
        ref: "test/unit/ethersV6ToolboxConfig.test.ts (12 tests; toolbox v6 and hardhat-ethers v3 read contracts/package.json)"
        status: pass
    human_judgment: false
  - id: D5
    description: "CI hardhat-compile, slither and mythril install with npm ci in working-directory contracts, analyse contracts/contracts/honeypot/HoneypotChecker.sol from the package, write ../reports; the root Mythril gate line is unchanged"
    requirement: HH-01
    verification:
      - kind: unit
        ref: "test/unit/ci/workflowLimits.test.ts, test/unit/ci/rootFileGuard.test.ts (8 tests)"
        status: pass
      - kind: other
        ref: "Task 3 <automated> greps (7 working-directory: contracts lines, contracts/package-lock.json, ../reports/mythril-honeypot.json, root gate line, every deploy command starts with cd contracts)"
        status: pass
    human_judgment: true
    rationale: "The Linux CI run of the three jobs is only observable at the phase push (the plan's done criterion)"

duration: 13min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 10: Root Rewired to the Contracts Package (HH-01, DEPS-04) Summary

**The fork harness now compiles and starts Hardhat with cwd `contracts/` and reads every artifact from `contracts/artifacts/`. Every reader of the Ignition record (backup-state, the db:upgrade temp repo, honeypotDeploy and the three realpath ABI readers) uses `contracts/ignition/deployments`. The root package lost all 18 Hardhat-family dependencies (lock: 463 entries removed, none added or changed). CI's three contracts jobs install and run inside `contracts/`. No file under `contracts/` and no recording changed.**

## Performance

- **Duration:** about 13 min
- **Started:** 2026-12-09T15:11:51Z
- **Completed:** 2026-12-09T15:24:39Z
- **Tasks:** 3 of 3
- **Files modified:** 30 (13 in Task 1, 12 in Task 2, 5 in Task 3)

## Accomplishments

- **Fork harness (AC-37 code part):** `test/fork/setup.ts` runs `npx hardhat compile --quiet` and `npx hardhat node --fork ...` with `cwd: path.resolve(__dirname, '..', '..', 'contracts')`, keeping `env: buildHardhatChildEnv(process.env)` and the redaction. All 10 artifact reads now point into `contracts/artifacts/`: HoneypotChecker in six fork tests, the Honeypot fixture twice, the RugPull fixture, FakeToken in snipeLifecycle, and forkKit's `path.join`. The rails still resolve the repo root from their own `__dirname` and block `.env` by basename, so the new cwd leaves them as strict as before. `npm run test:fork` with `ETH_FORK_RPC_URL` unset exits 1 with an error naming the variable, and the rails ledger is empty, so nothing was spawned.
- **Rails tests:** `hardhatConfigIsolation.test.ts` now parses `contracts/hardhat.config.ts`. `hardhatChildEnv.test.ts` has a new case (d) asserting that both launches carry that exact cwd. The `forkShellOnly.test.ts` closure scan now also reports any import that resolves into `contracts/`, with two self-check cases (the config, and an Ignition module).
- **Ignition record readers (AC-36):** `IGNITION_ROOT`, `CHAIN1_JOURNAL`, the self-check fixture paths and the header in `scripts/backup-state.ts` now name the new paths. `--self-check` passes 15/15, and `--verify` of the pre-move archive 2026-12-08-2 passes (17 entries). `verifyFolder` works from the archive's own MANIFEST and never consults the constants, so RESEARCH A8 holds. `tempRepo.ts` (`CHAIN1_JOURNAL_REL` and the two other record paths), `honeypotDeploy.eth.test.ts` and the `checkerInterface()` readers in `world.ts`, AUD-TX-002 and AUD-TX-003 also use the new paths. They read the same bytes, so no recording changed. The repo-wide grep for the old path (slash, quoted-join and comment forms, outside contracts/, .planning/ and docs/) prints nothing.
- **Root prune (AC-33, DEPS-04, AC-39 part):** removed `@openzeppelin/contracts` (OD-1) and every `@nomicfoundation/*` package (8). Also removed `hardhat`, `hardhat-gas-reporter`, `solidity-coverage`, `@typechain/ethers-v6`, `@typechain/hardhat`, `typechain`, `chai`, `@types/chai` and `@types/mocha`, 18 packages in all. `npx -y npm@11.21.3 install --no-audit --no-fund` rewrote the lock. Compared entry by entry, 463 entries were removed and none were added or changed. With the histogram algorithm the lock diff is pure deletions. `npm ls hardhat --json` shows no hardhat entry. `tsconfig.json` is now `types: ["node"]` with `include: ["src/**/*"]`, and `tsc --noEmit` passes for `tsconfig.json`, `tsconfig.bot.json` and `tsconfig.fork24.json` (the only config that extends the root one). ESLint now ignores `contracts/`.
- **Toolbox test:** both config cases now read `contracts/hardhat.config.ts`. The toolbox v6 and hardhat-ethers v3 cases read `contracts/package.json` (6.1.0 and 3.1.2). The root ethers 6.16 assertion is unchanged; 25-23 owns it.
- **Preflight text:** both remediation strings now say `run cd contracts && npx ts-node scripts/deploy-honeypot-checker.ts <chain>`. Only operator text changed. `test/unit/preflight/honeypotCheckerCode.test.ts` pins only the going-live.md pointer, and it passes 3/3.
- **Old paths gone (D-ROLLBACK):** the root `artifacts/` (37 files), `typechain-types/` (78) and `cache/solidity-files-cache.json` were deleted. `hardhat.config.ts` and `ignition/` were already absent at the root, and nothing untracked was left under `ignition/`. The fork RPC cache was moved, not deleted (see Decisions).
- **CI (Task 3):** `hardhat-compile`, `slither` and `mythril` now run `npm ci` with `working-directory: contracts` (no legacy-peer flag) and cache on `contracts/package-lock.json`. Slither and Mythril analyse `contracts/honeypot/HoneypotChecker.sol` from inside the package (`contracts/contracts/...` from the root), using the same OpenZeppelin remap relative to the package, and write `../reports/*.json`. The Mythril severity gate line at the root is byte-for-byte unchanged. Mythril installs the root and the package and caches on both lockfiles. `node-version`, the root install flag and every `timeout-minutes` are unchanged. The workflow parses, and from `contracts/` the source file and both `@openzeppelin` imports resolve.
- **Docs:** README (paths, the Hardhat section, the layout list, CI and tooling paragraphs), going-live.md (both deploy commands), CONFIGURATION.md and DEVELOPMENT.md now point at `contracts/`. Every deploy command in docs, README and src starts with `cd contracts`.

## Task Commits

1. **Task 1 (tracer): fork harness and fork tests use the package**: `5ed417f3` (refactor). Tracer gate: interactive run, end-of-phase mode, automated-only verify. I re-ran the Task 1 `<automated>` exactly as written and it exited 0 before Task 2 started.
2. **Task 2: root prune and every root user of the old paths**: `cc232149` (refactor; DEPS-04 list in the body)
3. **Task 3: CI contracts jobs and operator docs follow the package**: `6e01dd29` (ci)

## Files Created/Modified

- `test/fork/setup.ts`: both Hardhat launches use cwd `contracts/`; comment names `contracts/artifacts/`
- `test/fork/{antiRugDetector,captureRehearsal,exitStatePersistence,honeypotChecker,honeypotMultiAmount,realLaunchReplay}.fork.test.ts`, `test/fork/snipeLifecycle.test.ts`, `test/fork/phase24/forkKit.ts`: artifact reads point into `contracts/artifacts/`
- `test/fork/helpers/hardhatChildEnv.ts`: header names `contracts/hardhat.config.ts` and the new cwd
- `test/unit/hardhatConfigIsolation.test.ts`: parses `contracts/hardhat.config.ts`
- `test/unit/rails/forkShellOnly.test.ts`: closure scan flags imports into `contracts/`, with self-checks
- `test/unit/rails/hardhatChildEnv.test.ts`: case (d), both launches use cwd `contracts/`
- `scripts/backup-state.ts`: record paths and header (A8 note)
- `test/integration/fixtures/tempRepo.ts`, `test/integration/honeypotDeploy.eth.test.ts`, `test/realpath/harness/world.ts`, `test/realpath/triage/fixtures/AUD-TX-00{2-two-tokens,3-second-launch}.ts`: record paths
- `test/unit/ethersV6ToolboxConfig.test.ts`: reads the package's manifest and config
- `src/preflight.ts`: remediation text only
- `package.json`, `package-lock.json`: 18 packages removed
- `tsconfig.json`, `eslint.config.mjs`: root type-check and lint no longer cover Hardhat
- `.github/workflows/test.yml`: contracts jobs work inside `contracts/`
- `README.md`, `docs/operations/going-live.md`, `docs/CONFIGURATION.md`, `docs/DEVELOPMENT.md`: paths and commands

## Decisions Made

- **Fork RPC cache moved, not deleted.** Root `cache/` held Hardhat's `solidity-files-cache.json` and `hardhat-network-fork/`, which has 12,362 cached fork RPC responses from the earlier root fork runs. Run from `contracts/`, Hardhat looks for that cache under `contracts/cache/`. I moved `hardhat-network-fork/` there (12,362 files before and after; gitignored by the existing `cache/` rule) and deleted the rest of root `cache/`. That way the operator's 25-26 fork run uses the same cached responses the pre-move runs used, and nothing is left at the old path.
- **Lock rewritten with `npx -y npm@11.21.3`**, the npm 25-09 used and the phase's planned pin. The npm on PATH is 11.17.0. The root `.npmrc` (legacy-peer-deps) is still in place; 25-25 removes it.
- **Mythril caches on both lockfiles** (a multi-line `cache-dependency-path`), since that job runs two installs. The other two jobs cache on `contracts/package-lock.json` only.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Closure scan also flags any import into contracts/**
- **Found during:** Task 1
- **Issue:** The plan asked to point the forkShellOnly `hardhat.config` detection at `contracts/hardhat.config.ts`. The existing basename test already matches that file. Once Hardhat lives in its own package, though, any other import into `contracts/` from the Vitest main process (for example an Ignition module that loads Hardhat) would not have been flagged.
- **Fix:** kept the basename test and added a `contracts/` prefix check, plus two self-check cases.
- **Files modified:** `test/unit/rails/forkShellOnly.test.ts`
- **Verification:** forkShellOnly passes, including the new self-checks
- **Committed in:** `5ed417f3`

**2. [Rule 1 - Bug] DEVELOPMENT.md told developers to put the fork RPC in `.env` (`ETH_FORK_RPC_URL` or `ALCHEMY_URL`)**
- **Found during:** Task 3, on the same line as the `hardhat.config.ts` path the plan lists
- **Issue:** Since 25-05 and 25-06 the harness reads `ETH_FORK_RPC_URL` from the shell only, never from `.env`, and the `ALCHEMY_URL` fallback is gone. Following that line would make the fork run fail.
- **Fix:** the line now names `contracts/hardhat.config.ts`, the `cd contracts && npm ci` install, and the shell-only variable.
- **Files modified:** `docs/DEVELOPMENT.md`
- **Committed in:** `6e01dd29`

**3. [Rule 2 - Missing Critical] Fork RPC cache preserved under contracts/cache/**: see Decisions. The plan said to delete root `cache/`. The cache is still gone from the old path (D-ROLLBACK holds); only its fork-response half was moved to where Hardhat now looks for it.

**Additional checks beyond the plan's list:** each check below covers files this plan changed, and each ran once. They were `tsc` on `tsconfig.bot.json` and `tsconfig.fork24.json`, `test/integration/backupState.test.ts`, the four realpath users of `tempRepo.ts` (AUD-DB-034, AUD-DB-043, AUD-SCRIPTS-016, AUD-SCRIPTS-020), `test/unit/preflight/honeypotCheckerCode.test.ts`, and `npm ls --all`. All passed apart from the `npm ls --all` exit, which is explained below.

---

**Total deviations:** 3 auto-fixed (2 missing critical, 1 doc bug)
**Impact on plan:** the scan is stricter, one stale operator instruction is corrected, and a gitignored cache is kept. No scope creep. `src/` changed only in the preflight remediation text.

## Issues Encountered

- **`npm ls --all` at the root exits 1 with two `invalid` peer entries:** `ethers@6.16.0` against the `6.7.1` peer of `@flashbots/ethers-provider-bundle`, and `vitest@4.1.1` against the `4.1.2` peer of `@vitest/coverage-v8`. Neither comes from this plan, because no lock entry was added or changed (only removals). The current `.npmrc` legacy-peer setting hides both conflicts. RESEARCH assigns the fix to later plans: the flashbots override (AUD-ROOT-001 / OD-2) and the dev-tool minors in the deps plans, then 25-25's lock regeneration, which must end with `npm ls --all` exiting 0.
- **npm printed an `install-scripts` warning** for better-sqlite3, bufferutil, es5-ext and utf-8-validate. npm only removed packages and reinstalled none, so no install script was due. better-sqlite3's existing native binding loads (an in-memory `select 1` returns 1), and the db:upgrade, backupState and realpath tests that open SQLite all pass.
- **D-STOP-THE-LINE check:** across `a164f084..6e01dd29`, `git diff --name-only -- contracts test/realpath/recordings` is empty. No Ignition record, contract source or recording changed.

## Known Stubs

None.

## Threat Flags

None. T-25-23 is mitigated: new record path, `--self-check` passes, the old archive verifies, and the repo-wide grep is empty. T-25-24 is mitigated: the jobs keep the `contracts/**` trigger and scan the moved source from the package. T-25-25 is mitigated: root `artifacts/`, `cache/` and `typechain-types/` are gone, with no shim.

## User Setup Required

None. The operator's fork run in 25-26 needs `contracts/` installed (`cd contracts && npm ci`, done locally by 25-09) and `ETH_FORK_RPC_URL` in the shell.

## Next Phase Readiness

AC-33, AC-36 and the code half of AC-37 hold. The W2 gate (25-13) can run the full suite against the rewired root. The live halves come later: the fork run is in 25-26, and the Linux CI run of the three contracts jobs happens at the phase push.

## Self-Check: PASSED

- FOUND commits (ancestors of HEAD): `5ed417f3`, `cc232149`, `6e01dd29`
- FOUND: `test/fork/setup.ts`, `scripts/backup-state.ts`, `.github/workflows/test.yml`, `contracts/cache/hardhat-network-fork`
- Task 1, 2 and 3 `<automated>` verifies each exit 0 when run as written. The plan-level `<verification>` is task verifies only (D-02).
- Stub scan over the plan diff: none.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
