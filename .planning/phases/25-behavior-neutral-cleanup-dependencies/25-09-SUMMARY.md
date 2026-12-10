---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 09
subsystem: infra
tags: [hardhat, hardhat-2.26.0, ignition, solidity, npm, contracts-package, relocation]

requires:
  - phase: 25-05
    provides: "rails-state guard around the Hardhat config's dotenv call; buildHardhatChildEnv drops PRIVATE_KEY / DEPLOY_PRIVATE_KEY / ALCHEMY_URL"
  - phase: 25-08
    provides: "W1 gate passed; AUD-TESTI-017 / -021 / -024 fix commits are ancestors (AC-30)"
provides:
  - "contracts/ as a standalone Hardhat 2.26.0 package (package.json, package-lock.json, tsconfig.json) with exact pins equal to today's root lock"
  - "the moved Solidity sources, fixtures, config, Ignition module, Ignition deployment record and deploy script under contracts/ (100% renames)"
  - "25-HH01-EVIDENCE.json: byte-identical pre/post bytecode table, Ignition hashes against the SAFE-01 manifest, deployed addresses"
affects: [25-10, 25-13, phase-26, phase-30]

actuals:
  tokens: 76700
  tasks: 2
  commits: 3
plan_head_before: 61f6deaee7501c347d41a3e53afa0d773038d2ce
plan_head_after: 2c2cfe5ba5e39d1b360ff8c57be09d332946c6e6

tech-stack:
  added: ["contracts/ npm package (same Hardhat 2.26.0 / toolbox 6.1.0 / OpenZeppelin 5.4.0 versions as the root lock; direct pins only, 51 transitive versions are new, see Correction)"]
  patterns:
    - "Contracts package reads the single root .env by explicit path (path.resolve(__dirname, '..', '.env')), still behind the 25-05 rails-state guard"
    - "AC-35 proof: sha256 table of bytecode and deployedBytecode per sourceName:contractName, written outside the repo before and after, compared with cmp"

key-files:
  created:
    - contracts/package.json
    - contracts/package-lock.json
    - contracts/tsconfig.json
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-HH01-EVIDENCE.json
  modified:
    - contracts/hardhat.config.ts (moved from hardhat.config.ts; dotenv path argument only)
    - contracts/scripts/deploy-honeypot-checker.ts (moved from scripts/; logger path, dotenv path, spawn cwd)
    - .gitattributes
    - .gitignore

key-decisions:
  - "25-09: contracts/ is a standalone Hardhat 2.26.0 package; every pin equals today's root lock version (dotenv 17.2.0 included), so the relocation installs no new direct versions (CORRECTED 2026-12-10: 51 transitive versions are new, see Correction) and the bytecode cannot drift"
  - "25-09: the deploy script keeps its import of the root logger (../../src/utils/logger) as a pure relocation; it only type-checks and runs with the root installed. Phase 30 (Hardhat 3 rework) owns removing that cross-package import"

patterns-established:
  - "Hardhat compiles in this repo run through buildHardhatChildEnv, so no real .env reaches a Hardhat process (AC-59)"

requirements-completed: [HH-01]

coverage:
  - id: D1
    description: "Byte-pure rename of the contracts tooling into contracts/ (18 files, all 100% renames), with the -text rule and the Ignition .gitignore negation following the record in the same commit"
    requirement: HH-01
    verification:
      - kind: other
        ref: "Task 1 <automated>: git show --summary -M HEAD counts 18 renames at 100%, 0 below; grep -qxF 'contracts/ignition/deployments/** -text' .gitattributes"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-34: the 10 moved Ignition files match the 2026-12-08-2 SAFE-01 manifest; chain-1 and chain-11155111 addresses read offline"
    requirement: HH-01
    verification:
      - kind: other
        ref: "Task 1 <automated> manifest check: IGNITION OK 10"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-32: contracts/ installs with npm ci (npm 11.21.3, no legacy-peer flag), npm ls --all clean, pins equal the root lock, tsc --noEmit passes in the package"
    requirement: HH-01
    verification:
      - kind: other
        ref: "Task 2 <automated>: npm ci && npm ls --all && pin-drift check && tsc --noEmit -p tsconfig.json && the two hardhat.config.ts greps"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-35: post-move compile in contracts/ is byte-identical to the pre-move root compile for all 18 contracts (bytecode and deployedBytecode, metadata hash included)"
    requirement: HH-01
    verification:
      - kind: other
        ref: "cmp $TEMP/hh01-pre.json $TEMP/hh01-post.json (exit 0) and cmp of the raw bytecode files (exit 0); 25-HH01-EVIDENCE.json all_equal true"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 09: Contracts Package Relocation (HH-01) Summary

**contracts/ is now its own Hardhat 2.26.0 package, pinned exactly to today's root-lock versions. The move was a pure `git mv` (18 files, all 100% renames), the 10 Ignition record files match the SAFE-01 manifest, and the post-move build is byte-identical to the pre-move build for all 18 contracts.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-09T15:04:08Z
- **Completed:** 2026-12-09T15:09:03Z
- **Tasks:** 2 of 2
- **Files changed:** 24 (18 renames, 2 of them also edited; 3 new package files; .gitattributes, .gitignore and the evidence file)

## Accomplishments

- **Rename commit `67607944`:** `git mv` only. It moved `contracts/FakeToken.sol`, `contracts/honeypot/HoneypotChecker.sol`, the two fixtures (`test/fixtures/contracts/{Honeypot,RugPull}.sol`), `hardhat.config.ts`, the Ignition module and `.gitignore`, all 10 tracked `ignition/deployments/**` files, and `scripts/deploy-honeypot-checker.ts` into `contracts/`. The same commit moved the `.gitattributes` `-text` rule to `contracts/ignition/deployments/** -text`, updated the `.gitignore` negation to `!contracts/ignition/deployments/*/artifacts/`, and added `/contracts/node_modules`.
- **AC-34:** each of the 10 Ignition files at its new path matches the sha256 its old path has in `~/crypto-snipe-bot-backups/2026-12-08-2/MANIFEST.json` (IGNITION OK 10). Both chains still record `HoneypotCheckerModule#HoneypotChecker` at `0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD` (read offline).
- **AC-32:** `contracts/package.json` (`crypto-snipe-bot-contracts`) pins 23 packages exactly. Each pin was checked against the root `package-lock.json` before writing: all 23 matched, so nothing needed correcting. `npm ci` under npm 11.21.3 exits 0 without `--legacy-peer-deps`, since `contracts/` has no `.npmrc` and `npm config get legacy-peer-deps` reports false there. `npm ls --all` exits 0, all 587 lock entries resolve from registry.npmjs.org, and `tsc --noEmit -p tsconfig.json` passes inside the package.
- **AC-35:** `npx hardhat compile --force` ran at the root before the move and in `contracts/` after it. Both runs used Hardhat 2.26.0, solc 0.8.28 and evm target paris, and both used `buildHardhatChildEnv`. Both compiled 14 Solidity files into 18 contracts. The sha256 tables match byte for byte, and so do the raw `bytecode` and `deployedBytecode` strings, metadata hash included.

## Task Commits

1. **Task 1 (tracer): pre-move build table, then the byte-pure rename commit:** `67607944` (refactor). Tracer gate: the Task 1 `<automated>` verify re-ran end to end and passed before Task 2 started.
2. **Task 2: the package files, a clean npm ci, and the byte-identical post-move build:** `a382a6f9` (build), `2c2cfe5b` (docs: evidence)

## Files Created/Modified

- `contracts/package.json`: the standalone package; exact pins at today's root-lock versions
- `contracts/package-lock.json`: lockfile from npm 11.21.3, no legacy-peer flag
- `contracts/tsconfig.json`: commonjs, ES2022, strict; types node/hardhat/chai/mocha; includes the config, `scripts` and `ignition/modules`, so ts-node and tsc never fall back to the root tsconfig
- `contracts/hardhat.config.ts`: moved. The only edit is the dotenv argument, now `{ path: path.resolve(__dirname, '..', '.env') }` (the root .env). The 25-05 rails-state guard is unchanged.
- `contracts/scripts/deploy-honeypot-checker.ts`: moved. The logger import is now `../../src/utils/logger`. An `import * as path` was added for the two path arguments. dotenv reads the root .env by explicit path and stays after the logger import (D-03). The `npx hardhat ignition deploy` spawn now runs with `cwd: path.resolve(__dirname, '..')`.
- `.gitattributes`, `.gitignore`: the Ignition rules now point at the new paths; `/contracts/node_modules` added
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-HH01-EVIDENCE.json`: per-contract pre/post hashes, `all_equal: true`, the 10 Ignition paths with sha256 and manifest sha256, and the deployed addresses

## Decisions Made

- I kept the deploy script's import of the root logger (`../../src/utils/logger`), following RESEARCH Open Question 3. **Note for Phase 30:** the script reaches across the package boundary into the root `src/`, so it only type-checks and runs while the root is installed. The Hardhat 3 rework should replace it.
- `contracts/tsconfig.json` sets `noEmit: true` and has no `outDir`. The package compiles no TypeScript output; ts-node and tsc only check types.

## Deviations from Plan

None. The plan ran as written. The only addition is the `import * as path from 'path'` line in the deploy script, which the plan's two `path.resolve(...)` arguments need.

## Issues Encountered

- **npm 11.21.3 printed an `install-scripts` warning** for `keccak@3.0.4` and `secp256k1@4.0.5` (`node-gyp-build || exit 0` is not covered by allowScripts). I checked this before accepting it. Both packages ship win32-x64 prebuilds, and `require('<pkg>/bindings')` loads the native binding from `contracts/node_modules` without the install step. The root install has no locally built binding either. The compile does not use either package, so the warning has no effect here.
- npm printed deprecation warnings (glob 5/7/8/10, inflight, lodash.isequal, uuid 8, @noble/hashes beta). These packages arrive transitively at the same versions the root installs today. [CORRECTED 2026-12-10: false for 51 transitive versions, see Correction below.] Upgrading them is out of scope for a pure relocation; Hardhat 3 in Phase 30 replaces this tree.

## Notes for 25-10 (root rewiring)

The root still points at the old paths until 25-10, so these break in between and are 25-10's job:

- `test/fork/setup.ts` runs `npx hardhat compile` and `hardhat node` at the root.
- The 6 fork tests load `../../artifacts/...`.
- `scripts/backup-state.ts` sets `IGNITION_ROOT` and `CHAIN1_JOURNAL`.
- `test/integration/fixtures/tempRepo.ts` and `honeypotDeploy.eth.test.ts` use the old Ignition paths.
- Root `tsconfig.json` still includes `hardhat.config.ts` and has `types: hardhat, chai`.
- `test/unit/ethersV6ToolboxConfig.test.ts` reads the root config.
- `eslint.config.mjs` and CI's hardhat-compile, slither and mythril jobs still use the old layout.
- `docs/operations/going-live.md` still gives the old deploy command.
- Root `package.json` still lists the Hardhat dependencies.
- The usage comments in the deploy script header still say `npx ts-node scripts/deploy-honeypot-checker.ts`. They were left unedited to keep the commit a pure relocation.

The root `artifacts/`, `cache/` and `typechain-types/` (gitignored, rebuilt by the pre-move compile) are AC-36's to delete.

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

AC-32, AC-34 and AC-35 hold with committed evidence. Plan 25-10 (root rewiring) can start. The W2 gate (25-13) runs the full suite once 25-10 has rewired the root.

## Self-Check: PASSED

- FOUND: contracts/package.json, contracts/package-lock.json, contracts/tsconfig.json, contracts/hardhat.config.ts, contracts/scripts/deploy-honeypot-checker.ts, 25-HH01-EVIDENCE.json
- FOUND commits (ancestors of HEAD): 67607944, a382a6f9, 2c2cfe5b
- Task 1 and Task 2 `<automated>` verifies both exit 0. The plan-level `<verification>` is task verifies only (D-02).
- Stub scan: none. Threat flags: none. No new network endpoint, auth path or schema surface. The threat-model mitigations T-25-20, T-25-21 and T-25-22 are applied as planned; T-25-SC was only half applied (see Correction below).


## Correction (2026-12-10, phase-close security gate)

The phase-close security audit (25-SECURITY.md, slice S1) found that this summary's "no new versions" claim holds for the 23 direct pins only. Task 2's verify compared the direct pins with the root lock; `npm install` in contracts/ resolved the transitive tree fresh from the registry. Against the root lock at `a382a6f9^` and at the phase close, `contracts/package-lock.json` holds 51 name@version entries that no root lock held: 33 patch and 14 minor bumps of packages the root had (among them @noble/curves 1.9.7, @noble/hashes 1.8.2, pbkdf2 3.1.7, secp256k1 4.0.5, cipher-base 1.0.7, hash-base 3.1.2, ripemd160 2.0.3, bn.js 5.2.5 and 4.12.5, viem 2.58.10, ox 0.14.67, ws 7.5.14 and 8.23.1) and four older stream helpers that hash-base 3.1.2 pulls in (readable-stream 2.3.8, isarray 1.0.0, core-util-is 1.0.3, process-nextick-args 2.0.1). All are registry-resolved with integrity hashes. The bytecode proof (AC-35, 18/18 identical) is unaffected: compile output depends on solc 0.8.28, not on these packages.

The operator accepted the 51 versions on record at the security gate (25-SECURITY.md Accepted Risks Log, 2026-12-10). The contracts tree's known vulnerabilities (npm audit: 44, 12 high, 0 critical, almost all from the pinned Hardhat 2.26.0 toolchain) are registered as AUD-CONTRACTS-007 (S2, owner Phase 30). Interim rule until Phase 30: run no contract deploy (the only process that loads DEPLOY_PRIVATE_KEY).

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
