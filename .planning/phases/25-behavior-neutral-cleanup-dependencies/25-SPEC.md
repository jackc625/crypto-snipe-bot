# Phase 25: Behavior-Neutral Cleanup & Dependencies — Specification

**Created:** 2026-12-08
**Ambiguity score:** 0.13 (gate: ≤ 0.20; 0.17 when the gate passed after round 3, 0.13 after the edge and must-NOT probes)
**Requirements:** 17 locked

## Goal

At the end of Phase 25:
- Every tracked text file is checked in with LF line endings, and Prettier formatting is applied in one `fmt:` commit.
- The audited dead code and both import cycles are gone, and env loads once, as the first import of each entry point.
- Hardhat 2 contracts tooling lives in its own `contracts/` package.
- Every root runtime dependency is at latest, `npm audit --omit=dev` reports 0, and `npm ci` passes without `--legacy-peer-deps`.
- The project runs on Node 26.
- Every commit except the single CLEAN-05 alert fix has zero decision-trace diff.

## Background

Measured on `main` at c479c493 (2026-12-08), after Phase 24 merged:

- **Line endings and format.** The root `.gitattributes` pins only `.planning/intel/**`. `test/realpath/recordings/` has its own `* text=auto eol=lf`. The operator machine has `core.autocrlf=true`, so a re-checkout writes CRLF working copies of the tracked LF files under `ignition/deployments/` (AUD-OD21-001). There is no formatter, knip or cycle checker.
- **Dead code.**
  - `src/anti-rug/raceTelemetry.ts` and its unit test: OD-9 ruled delete-after-audit (D-53).
  - `src/utils/gasManager.ts` (48 lines, AUD-TX-013).
  - `src/utils/pairDiscovery.ts` (19 lines).
  - Legacy single-chain functions in `src/utils/tokenSafety.ts` (527 lines) and dead buy-slice code (AUD-BUY-026).
  - Single-argument lock and timer overloads plus three dead registrars (AUD-EXIT-012).
  - Two import cycles: the anti-rug registry, and `alphaDrop → bot → telegramListener` (CLEAN-03).
- **Env loading.** dotenv is called from `src/config.ts`, `src/main.ts`, `src/preflight.ts`, `src/utils/notifier.ts` and 18 scripts.
- **Alert text.** `src/bot.ts:2352` (V2) and `:2762` (V3) set `const isHoneypot = false`. The New-Token alert prints "Honeypot: No" and the decision log writes `isHoneypot: false` from that constant (AUD-BUY-009, S3; its recommendation says Phase 29, but CLEAN-05 maps it here).
- **Repo junk.** Tracked: `.DS_Store` and four `.idea/` files (AUD-ROOT-005). Untracked but gitignored at the root: `cookies.txt` (226 bytes) and `.bot-state.json.bak` (89 bytes). No `.claude/worktrees/agent-*` exist today.
- **`.env.example` drift (AUD-ROOT-004).** `ETH_FORK_RPC_URL` and `NODE_ENV` are missing, and some listed keys are unread.
- **`scripts/check-empty-files.sh` (AUD-SCRIPTS-010)** checks the working-tree file, not the staged blob.
- **Fork harness (open, recommended for Phase 25 when it owned the first fork run, which moved to Phase 24).**
  - AUD-TESTI-017: the Hardhat child inherits the real `.env`, with an `ALCHEMY_URL` fallback.
  - AUD-TESTI-021: guards return early, so a test that never ran reports a pass.
  - AUD-TESTI-024: tripwire copies are inline, `snipeLifecycle` has none, and a tripped gate returns instead of failing.
  - AUD-TESTI-019, -022 and -023 are assertion-quality findings.
- **Contracts.**
  - `contracts/` holds `FakeToken.sol` and `honeypot/HoneypotChecker.sol`. `hardhat.config.ts` is at the root, calls `dotenv.config()`, and adds `test/fixtures/contracts` sources.
  - `ignition/modules/` and the tracked `ignition/deployments/chain-1` and `chain-11155111` records (OD-21) are at the root. `scripts/backup-state.ts` and `test/integration/fixtures/tempRepo.ts` hard-code `ignition/deployments`.
  - Six fork tests read `../../artifacts/contracts/...` JSON, and `test/fork/setup.ts` spawns `npx hardhat node`.
- **Runtime.**
  - Everything runs on Node 22.16.0 by absolute path (D-21). The installed better-sqlite3 12.8.0 binary is built for Node 22's native-module version (ABI 127), and `scripts/db-upgrade.ts:108` refuses any other.
  - CI uses `node-version: '22'` and `npm ci --legacy-peer-deps` in four jobs, and `.npmrc` has `legacy-peer-deps=true`.
  - better-sqlite3 13.x needs Node ≥ 22 and ships one prebuilt binary per platform that works on any Node version.
  - Node 26 has been the active LTS since 2026-10-28 (support ends 2029-04-30). It is not installed locally.
- **package.json (AUD-ROOT-007).** `main: dist/index.js` (the file does not exist). No `engines`, no `packageManager`, no `.nvmrc`. `@types/express` is in `dependencies`.
- **Dependencies (`npm audit --omit=dev`): 11 prod vulnerabilities.**
  - Critical: `proxy-addr`.
  - High: `axios`, `body-parser`, `form-data`, `ip-address`, `ws`.
  - Moderate: `ethers`, `follow-redirects`, `qs`, `socks`, `uuid`.
  - `npm ls ethers` shows one ethers 6.16.0, flagged invalid against `@flashbots/ethers-provider-bundle@1.0.0`'s exact peer pin `6.7.1`; that pin is the root cause of `--legacy-peer-deps` (AUD-ROOT-001).
  - Outdated: axios 1.10→1.22, better-sqlite3 12.8→13.2, dotenv 17.2→18.0, ethers 6.16→6.17, express 5.2→5.3, helmet 8.1→8.3, pino 10.3→10.4, uuid 13→14, ws 8.20→8.23. telegram 2.26.22 is current.
- **Behavior-neutral proof tooling (Phase 23).**
  - Golden-master recordings under `test/realpath/recordings/` are compared byte for byte.
  - `npm run check:commits` fails any non-`behavior:` commit that changes a recording, and any `behavior:` commit without a decision ID.
  - `npm run check:recordings-compared` fails a full realpath run that skipped a recording.
  - `npm run check:census` counts signing sites.

## Requirements

1. **Line endings**: Every tracked text file uses LF, and the Ignition record is stored byte-for-byte.
   - Current: `.gitattributes` pins only `.planning/intel/**`, and `core.autocrlf=true` writes CRLF copies of `ignition/deployments` on re-checkout.
   - Target: the root `.gitattributes` adds `* text=auto eol=lf` and `ignition/deployments/** -text` (the rule follows the record to its new path in R11). `git add --renormalize .` lands in its own commit, before the Prettier commit.
   - Acceptance: AC-01..AC-04.

2. **One format commit**: Prettier with the Tailwind plugin is applied once.
   - Current: no formatter.
   - Target: Prettier and `prettier-plugin-tailwindcss` are configured and applied in exactly one `fmt:` commit, listed in `.git-blame-ignore-revs`. It covers root code and `dashboard/src`. It excludes `contracts/`, `.planning/`, `ignition/deployments/`, fork fixtures, golden-master recordings, JSON test fixtures, lockfiles, `data/` and `.env*`.
   - Acceptance: AC-05..AC-08.

3. **Dead code out**: The audited dead code is deleted, and knip reports no unused code at the root.
   - Current: the dead files and functions listed in Background exist; there is no knip.
   - Target: the CLEAN-02 list is deleted (raceTelemetry per OD-9, gasManager, pairDiscovery, legacy tokenSafety functions, dead buy-slice code, dead timer registrars, single-argument lock/timer overloads, dead imports). knip at the root reports 0 unused files, exports and dependencies.
   - Acceptance: AC-09..AC-11.

4. **No import cycles**: Both known cycles are removed.
   - Current: two cycles (the anti-rug registry; `alphaDrop → bot → telegramListener`).
   - Target: a cycle check over `src/` and `scripts/` that counts type-only imports reports 0.
   - Acceptance: AC-12.

5. **Env loads once, first**: Environment loading happens exactly once per process, as the first import of every entry point.
   - Current: dotenv is called from four `src/` modules and 18 scripts.
   - Target: each entry point (`src/main.ts` and each runnable `scripts/*.ts`) loads env as its first import. No other module calls dotenv, and a second load in one process does nothing. The real `.env` is never loaded under tests. `LOG_LEVEL` is Phase 29 (D-53) and is not part of this requirement.
   - Acceptance: AC-13..AC-15.

6. **Real honeypot verdict in the alert (CLEAN-05)**: New-Token alerts report the honeypot result that gated the buy.
   - Current: `const isHoneypot = false` in both the V2 and V3 paths feeds the "Honeypot: No" alert line and the decision-log `isHoneypot` field.
   - Target: the constant is deleted. The V2 and V3 alert line and the decision-log field read the verdict from the honeypot result that gated the buy. This is the phase's only `behavior:` commit, and it cites a decision card that records this ruling.
   - Acceptance: AC-16..AC-19.

7. **Repo junk swept safely**: Junk is untracked or relocated, and protected state is untouched.
   - Current: `.DS_Store` and four `.idea/` files are tracked; `cookies.txt` and `.bot-state.json.bak` sit at the root.
   - Target: the tracked junk is untracked. The two stale root files are copied to the backups folder with hashes, then removed from the root. `.claude/worktrees/agent-*/` is checked. `data/`, `.env*` and `ignition/deployments/` are proven untouched.
   - Acceptance: AC-20..AC-23.

8. **`.env.example` in sync (AUD-ROOT-004)**: `.env.example` matches the keys the code reads.
   - Current: `ETH_FORK_RPC_URL` and `NODE_ENV` are missing, some listed keys are unread, and there is no sync test.
   - Target: every key read in `src/`, `scripts/` and the contracts package config is listed with a default and a one-line description (D-ENV-EXAMPLE). No unread key is listed, and a sync test enforces both directions.
   - Acceptance: AC-24, AC-25.

9. **Staged-blob empty-file check (AUD-SCRIPTS-010)**: `check-empty-files.sh` checks what will be committed.
   - Current: it checks the working-tree file size, relative to the current folder.
   - Target: it reads the staged blob size from the repo root.
   - Acceptance: AC-26.

10. **Fork harness trustworthy before the move (AUD-TESTI-017, -021, -024)**: a fork pass means the fork tests ran, in isolation.
    - Current: the Hardhat child inherits the real `.env` with an `ALCHEMY_URL` fallback; guards return early and report a pass; tripwire copies are inline and incomplete.
    - Target: the Hardhat child gets an explicit minimal env. Under `npm run test:fork`, a missing mandatory precondition fails the run, other skips name their reason, and a run with zero executed tests fails. One shared chainId tripwire helper guards every fork file and fails the run when tripped. All of this lands before the R11 relocation. AUD-TESTI-019, -022 and -023 move to Phase 28.
    - Acceptance: AC-27..AC-31.

11. **Contracts package on Hardhat 2 (HH-01)**: contracts tooling is a pure relocation into its own `contracts/` package.
    - Current: Solidity sources, `hardhat.config.ts`, Ignition modules and the Ignition record are at the root, and Hardhat and toolbox packages are root dev dependencies.
    - Target: `contracts/` is its own npm package on Hardhat 2. It holds the Solidity sources, the Hardhat config, the Ignition modules, the Ignition deployment record, the Solidity test fixtures, and the scripts that run under Hardhat.
      - The root has no Hardhat dependency.
      - The record is hash-identical and the bytecode is byte-identical.
      - `backup-state.ts`, the temp-repo fixture, the fork harness spawn and the fork-test artifact paths point at the package.
      - No shim remains at the old paths (D-ROLLBACK).
    - Acceptance: AC-32..AC-37.

12. **Root manifest correct (HYG-02, DEPS-04)**: package.json describes how the project runs.
    - Current: nonexistent `main`; no `engines`, `packageManager` or `.nvmrc`; unused dev dependencies (typechain, chai, mocha types, toolbox extras).
    - Target: no `main` field, and `name` and `version` are correct. `engines.node` has a Node 26 floor. `packageManager` pins npm with the same major CI uses. `.nvmrc` names an exact Node 26 version. The audited unused dev dependencies are removed, and `@types/express` moves to `devDependencies`.
    - Acceptance: AC-38, AC-39.

13. **Node 26 runtime (OD-13 ruled)**: The project runs on Node 26.
    - Current: Node 22.16.0 locally (absolute path) and in CI; `db-upgrade` requires ABI 127; OD-13 is open until Phase 32, and Phase 26's CI-04 plans a Node 24 + 26 matrix.
    - Target:
      - Local runs, the test suite and CI use Node 26, and CI reads `.nvmrc`.
      - `db-upgrade` accepts Node 26 and refuses older versions.
      - The STATE.md run notes name Node 26 by absolute path.
      - OD-13 is recorded as ruled (Node 26) in the ROADMAP Operator Decision Index and Phase 25/26 text and in a new OD-13 decision card.
      - REQUIREMENTS CI-04 and Phase 26's success criterion test on Node 26 only.
    - Acceptance: AC-40..AC-42.

14. **Runtime dependencies at latest (DEPS-01, DEPS-02)**: Root runtime deps are current with zero prod vulnerabilities.
    - Current: 11 prod vulnerabilities, outdated runtime deps, `uuid` in use (`src/api/middleware/auth.ts:7`).
    - Target:
      - Every root runtime dependency is at its latest version, one major per commit.
      - Exceptions: `@openzeppelin/contracts` stays at 5.4.0 and moves to the contracts package (OD-1). `@flashbots/ethers-provider-bundle` stays at 1.0.0 with an `ethers` override until Phase 29 (OD-2). axios is kept and bumped to latest 1.x (OD-3).
      - dotenv 18 is loaded with `quiet: true`, and `uuid` is replaced by `crypto.randomUUID()`.
      - `npm ls ethers` shows one ethers, and `npm audit --omit=dev` reports 0.
    - Acceptance: AC-43..AC-46.

15. **Clean install (DEPS-03)**: `npm ci` needs no `--legacy-peer-deps`.
    - Current: `.npmrc` sets `legacy-peer-deps=true`, and CI passes the flag in four jobs.
    - Target: the `.npmrc` line and the CI flags are removed, and `npm ci` succeeds on Windows and on Linux CI.
    - Acceptance: AC-47.

16. **better-sqlite3 13 on a prod-DB copy (DEPS-06)**: The new driver is proven against real production data without touching it.
    - Current: better-sqlite3 12.8.0; DB at schema 8 after Phase 24's `db:upgrade`.
    - Target: better-sqlite3 13 opens a copy of the production DB, never the live file. Migrations, WAL mode and the persisted kill-switch state are intact on the copy.
    - Acceptance: AC-48, AC-49.

17. **Behavior-neutral proof for the phase**: Every non-behavior commit is proven to leave trading behavior unchanged.
    - Current: the Phase 23 tooling exists (`check:commits`, `check:recordings-compared`, `check:census`).
    - Target:
      - No recording changes outside the single `behavior:` commit, and that commit contains only CLEAN-05.
      - The census is unchanged except for deleted dead signing sites, each named.
      - Commit order holds (`.gitattributes` → Prettier; R10 → R11; better-sqlite3 13 → Node 26).
      - Every finding this phase closes is marked fixed with its commit in the findings register.
    - Acceptance: AC-50..AC-54.

## Boundaries

**In scope:**
- `.gitattributes` (LF plus Ignition `-text`) and the renormalize commit
- Prettier with the Tailwind plugin: one `fmt:` commit, `.git-blame-ignore-revs`, root code and `dashboard/src` only
- Dead-code deletion per CLEAN-02 (including raceTelemetry, OD-9 D-53), knip at zero at the root
- Removing both import cycles, with a cycle check at zero over `src/` and `scripts/`
- Env-first loading in every entry point (CLEAN-04 env part)
- CLEAN-05: real honeypot verdict in the V2/V3 alert and decision log, the one `behavior:` commit, with its decision card
- Repo-junk sweep (HYG-01), with stale root files relocated to the backups folder
- `.env.example` sync plus a sync test (AUD-ROOT-004)
- `check-empty-files.sh` staged-blob fix (AUD-SCRIPTS-010)
- Fork-harness fixes AUD-TESTI-017, -021 and -024, before the relocation
- Re-owning AUD-TESTI-019, -022 and -023 to Phase 28
- `contracts/` package relocation on Hardhat 2, with the Ignition record moved inside it (HH-01)
- Root manifest metadata, `.nvmrc`, and the dev-dependency prune (HYG-02, DEPS-04)
- Node 26 runtime: local, tests, CI, the `db-upgrade` check, STATE run notes, and recording OD-13 and the CI-04 change in ROADMAP and REQUIREMENTS
- Root runtime dependencies at latest, one major per commit; `uuid` → `crypto.randomUUID()`; `npm audit --omit=dev` 0; one ethers
- `npm ci` without `--legacy-peer-deps` (`.npmrc` and CI flags removed)
- better-sqlite3 13 verified on a prod-DB copy (DEPS-06)
- Deleting scripts/addLiquidity.ts and scripts/deploySepoliaTest.ts (AUD-SCRIPTS-001; D-07, 25-CONTEXT.md)

**Out of scope:**
- `LOG_LEVEL` from `.env` (CLEAN-04's second half): moved to Phase 29 by D-53, after the OD-57 logger redaction
- AUD-TESTI-019, -022 and -023 (fork assertion quality): Phase 28 (real-path test quality), per the round 1 ruling
- Replacing the Flashbots library (DEPS-05): Phase 29; Phase 25 keeps the interim `ethers` override (OD-2)
- axios → native `fetch` (DEPS-F1): future; OD-3 keeps axios
- Hardhat 3, OpenZeppelin above 5.4.0, the keystore deployer key, removing real networks from the Hardhat config (AUD-CONTRACTS-001): Phase 30 (HH-02..HH-05, OD-1, OD-22)
- Vitest 5, ESLint 10, TypeScript 7, `@types/node` major, ESM, the CI matrix, SHA-pinned actions: Phase 26 (TOOL-*, CI-04 build-out); Phase 25 only changes CI's Node version and install flag
- Dashboard dependencies, audit, knip and hardening: Phase 29 (DASH); Phase 25 only formats `dashboard/src`
- The scripts audit (HYG-03) and scripts/recover-sell-ladys.ts: Phase 29; addLiquidity.ts and deploySepoliaTest.ts moved into scope by D-07
- Domain restructure, `src/utils/` removal, dependency-cruiser rules, a single config module, the env schema (OD-63): Phase 27
- Blocking CI gates (format, knip, audit, gitleaks, Dependabot): Phase 31; Phase 25 does not make any gate blocking in CI
- Any live or mainnet action, or any Ignition deploy or verify: Phases 30 and 32 (D-EVIDENCE-BAR: submission-path bumps are not live-proven until Phase 32)

## Constraints

- **Order.** `.gitattributes` and renormalize come before the Prettier commit. The R10 fork-harness fixes come before the R11 relocation. better-sqlite3 13 comes before the Node 26 switch, because 12.8.0's binary loads only on Node 22.
- **Node 26 install.** Node 26 is installed and run by absolute path. `nvm use` is never used, because nvm-windows switches Node machine-wide (STATE D-21 practice). Node 26 is not installed today.
- **Gate between waves:** the full railed suite, `check:commits`, `check:recordings-compared` on a full realpath run, and `check:census`.
- **D-STOP-THE-LINE.** A cleanup or `deps:` commit that moves the decision trace on a money path, or any change to the Ignition record or bytecode during the relocation, halts the wave and is re-surfaced to the operator. It is never re-recorded or fixed in flight.
- **D-NONCE-AUTHORITY-ALL.** The census is unchanged except for deleted dead signing sites, including across the ethers bump.
- **D-ROLLBACK.** Dead paths are deleted outright. There are no shims at the old Hardhat or Ignition paths and no legacy fallback flags.
- **D-ENV-EXAMPLE [USER-BINDING].** Every key in `.env.example` has a default and a one-line description.
- **D-EVIDENCE-BAR.** The ethers, ws and axios bumps on the submission path are not called live-proven until Phase 32.
- **Prod-DB work** uses a copy made with SQLite's backup function, or with its `-wal`/`-shm` files, while nothing is writing. The live DB stays untouched.
- **Dependency exceptions** are fixed by operator decision: OD-1 (OpenZeppelin 5.4.0), OD-2 (Flashbots 1.0.0 plus the `ethers` override), OD-3 (keep axios).
- **Scope of `npm audit --omit=dev` 0** is the root package. The contracts package is dev tooling, and the dashboard is Phase 29.

## Acceptance Criteria

R1 — line endings
- [ ] AC-01: The root `.gitattributes` contains `* text=auto eol=lf` and an `ignition/deployments/** -text` rule (at the record's path at each point in the phase), and keeps the existing `.planning/intel/**` rule.
- [ ] AC-02: The renormalize commit changes only line endings: `git diff --ignore-cr-at-eol <commit>~1 <commit>` shows no content change outside `.gitattributes`.
- [ ] AC-03: After a fresh checkout, every Ignition deployment file's sha256 equals its entry in the SAFE-01 backup manifest.
- [ ] AC-04: Running `git add --renormalize .` again after the commit leaves `git status` clean.

R2 — format commit
- [ ] AC-05: Exactly one `fmt:` commit applies Prettier with `prettier-plugin-tailwindcss`, and its SHA is listed in `.git-blame-ignore-revs`.
- [ ] AC-06: That commit touches no file under `contracts/`, `.planning/`, `ignition/deployments/`, fork fixtures, `test/realpath/recordings/`, JSON test fixtures, any `package-lock.json`, `data/` or `.env*`.
- [ ] AC-07: Right after the `fmt:` commit and again at phase end, `prettier --check` over the configured scope passes, and `prettier --write` changes nothing.
- [ ] AC-08: The same commit formats `dashboard/src`. No dashboard dependency changes in the phase.

R3 — dead code
- [ ] AC-09: These no longer exist:
  - `src/anti-rug/raceTelemetry.ts` and `test/unit/anti-rug/raceTelemetry.test.ts`
  - `src/utils/gasManager.ts`, with its test and mocks
  - `src/utils/pairDiscovery.ts`
  - the legacy single-chain `tokenSafety` functions and dead buy-slice code (AUD-BUY-026)
  - the dead timer registrars and single-argument lock/timer overloads (AUD-EXIT-012)
- [ ] AC-10: knip at the root reports 0 unused files, 0 unused exports and 0 unused dependencies.
- [ ] AC-11: Before each file deletion, a search of `src/`, `scripts/` and `test/` (including `vi.mock` strings) finds no caller except the file's own test. `npm run check:vi-mock` passes after the deletions.

R4 — import cycles
- [ ] AC-12: The cycle check over `src/` and `scripts/`, counting type-only imports, reports 0 cycles. The anti-rug registry cycle and `alphaDrop → bot → telegramListener` are gone.

R5 — env loading
- [ ] AC-13: Every entry point (`src/main.ts` and each runnable `scripts/*.ts`) loads env as its first import. No other module in `src/` or `scripts/` calls dotenv.
  - Note (D-11, 25-CONTEXT.md, operator 2026-12-08): "every entry point" means every entry point that loads env today; it does so as its first import, through the one shared loader. Scripts that never read .env today (for example backup-state, verify-prod-untouched, forensic-db and the check-* gate tools) keep not reading it, and a test lists them by name.
- [ ] AC-14: A test shows that a second env load in the same process does nothing.
- [ ] AC-15: The real `.env` is never loaded under test runs: the SAFE-02 rails dotenv probe passes.

R6 — honeypot alert (CLEAN-05)
- [ ] AC-16: `isHoneypot = false` does not appear in `src/`. The V2 and V3 New-Token alert line and the decision-log `isHoneypot` field read the verdict from the honeypot result that gated the buy.
- [ ] AC-17: A test passes different verdicts to the V2 and V3 alert builders, and the alert text changes with the verdict.
- [ ] AC-18: The change is the phase's one planned `behavior:` commit (seven more `behavior(25-review)` commits, approved on cards OD-77 and OD-78, were accepted by the operator in 25-UAT.md test 1 on 2026-12-10). It cites a decision card ID in `.planning/audit/decisions/` that records this ruling. Its recording diff touches only the alert line and the `isHoneypot` log field.
- [ ] AC-19: AUD-BUY-009 is marked fixed with that commit.

R7 — repo junk
- [ ] AC-20: `git ls-files` lists no `.DS_Store` and no `.idea/` file, and both stay ignored.
- [ ] AC-21: `.bot-state.json.bak` and `cookies.txt` are copied to `C:/Users/jackc/crypto-snipe-bot-backups/<date>/` with their sha256 recorded, then removed from the repo root.
- [ ] AC-22: The sweep checks `.claude/worktrees/agent-*/`. Any worktree with uncommitted or unmerged work is listed, not removed.
- [ ] AC-23: A before/after sha256 check over `data/`, `.env*` and the Ignition record shows no change caused by the sweep.

R8 — `.env.example`
- [ ] AC-24: `.env.example` lists every env key read in `src/`, `scripts/` and the contracts package config, including `ETH_FORK_RPC_URL` and `NODE_ENV`. Templated per-chain keys are expanded over ETH, BSC, BASE and ARB. Each key has a default and a one-line description, and no unread key is listed.
- [ ] AC-25: A sync test fails when a key read by code is missing from `.env.example`, or when a listed key is never read. Test-only keys stay in `test/.env.test`.

R9 — empty-file check
- [ ] AC-26: `check-empty-files.sh` reads `git cat-file -s :<path>` from the repo root. A file staged empty with a non-empty working copy is reported, and running the script from a subfolder gives the same result.

R10 — fork harness
- [ ] AC-27: The spawned Hardhat child's environment contains no `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY` or `ALCHEMY_URL` even when the parent shell sets them. There is no `ALCHEMY_URL` fallback, and the Hardhat config skips dotenv under the fork harness.
- [ ] AC-28: Under `npm run test:fork`:
  - a missing `ETH_FORK_RPC_URL` or a missing compiled artifact fails the run
  - every other skip states its reason
  - a run in which zero tests executed fails
- [ ] AC-29: Every fork test file, including `snipeLifecycle`, uses one shared chainId tripwire helper. A non-harness node listening on 127.0.0.1:8545 makes the run fail.
- [ ] AC-30: The AUD-TESTI-017, -021 and -024 fixes land in commits before the R11 relocation commit.
- [ ] AC-31: AUD-TESTI-017, -021 and -024 are marked fixed with their commits, and AUD-TESTI-019, -022 and -023 have `owner_phase` 28.

R11 — contracts package
- [ ] AC-32: `contracts/` has its own `package.json` and lockfile on Hardhat 2. It holds the Solidity sources, the Hardhat config, the Ignition modules, the Ignition deployment record, the Solidity test fixtures and the Hardhat-run scripts. `npm ci` inside it succeeds without `--legacy-peer-deps`.
- [ ] AC-33: At the root, `npm ls hardhat` is empty, package.json lists no `hardhat` or `@nomicfoundation/*` package, and no file in `src/` imports from `contracts/`.
- [ ] AC-34: Every moved Ignition file's sha256 equals its SAFE-01 manifest entry. An offline read of the package's deployments lists `chain-1` and `chain-11155111` with their recorded addresses.
- [ ] AC-35: Every compiled contract's `bytecode` and `deployedBytecode`, including the metadata hash, is byte-identical to the pre-move build.
- [ ] AC-36: `scripts/backup-state.ts` and `test/integration/fixtures/tempRepo.ts` use the new record path, and no file, shim or copy remains at the old Hardhat or Ignition paths.
- [ ] AC-37: `npm run test:fork` passes with the harness spawning Hardhat from the package and reading artifacts from the package's paths.

R12 — manifest
- [ ] AC-38: The root `package.json` has no `main`, a correct `name` and `version`, `engines.node` with a Node 26 floor, and a `packageManager` npm pin whose major equals the npm CI uses. `.nvmrc` names an exact Node 26.x.y.
- [ ] AC-39: The audited unused dev dependencies (typechain, chai, mocha types, toolbox extras) are gone from the root, and `@types/express` is in `devDependencies` only.

R13 — Node 26
- [ ] AC-40: CI jobs read the Node version from `.nvmrc`, and the full suite passes locally and in CI on that Node 26 version.
- [ ] AC-41: `db-upgrade` accepts Node 26 and refuses older versions, shown by a test. No reference to Node 22.16 or ABI 127 remains in `src/`, `scripts/`, `package.json` or `.github/`.
- [ ] AC-42: OD-13 reads ruled (Node 26) in the ROADMAP Operator Decision Index, in the Phase 25 and 26 text, and in a new OD-13 decision card. REQUIREMENTS CI-04 and Phase 26 success criterion 4 test on Node 26 only. STATE.md run notes name Node 26 by absolute path.

R14 — runtime dependencies
- [ ] AC-43: `npm audit --omit=dev` at the root reports 0 vulnerabilities.
- [ ] AC-44: Every root runtime dependency is at its latest version, except `@openzeppelin/contracts` 5.4.0 (OD-1, moved to the contracts package) and `@flashbots/ethers-provider-bundle` 1.0.0 (OD-2). Each `deps:` commit moves at most one package across a major version, and each `overrides` entry is named with its reason in its commit message.
- [ ] AC-45: `uuid` is not a dependency and is not imported anywhere; `crypto.randomUUID()` replaces it. dotenv is called with `quiet: true`.
- [ ] AC-46: `npm ls ethers` shows exactly one ethers version and reports no invalid entry.

R15 — clean install
- [ ] AC-47: `.npmrc` has no `legacy-peer-deps` line, and no CI workflow passes `--legacy-peer-deps`. `npm ci` exits 0 on the operator's Windows machine and in Linux CI.

R16 — better-sqlite3 13
- [ ] AC-48: better-sqlite3 13 opens a copy of the production DB, made with SQLite's backup function or with its `-wal`/`-shm` files while nothing was writing. On the copy, migrations report the current schema, `journal_mode` is `wal`, and the persisted kill-switch value equals the value read under better-sqlite3 12.
- [ ] AC-49: The live DB file's sha256 and modified time are unchanged after the check.

R17 — behavior-neutral proof
- [ ] AC-50: `npm run check:commits` passes over the phase's commit range. No recording file changes in any commit except a `behavior:` commit: the CLEAN-05 one, which contains only the CLEAN-05 change, or one of the seven review fixes approved on cards OD-77 and OD-78 (amended 2026-12-10, 25-UAT.md test 1).
- [ ] AC-51: Each wave gate's full realpath run passes `npm run check:recordings-compared`.
- [ ] AC-52: `npm run check:census` passes, and its count differs from the Phase 24 baseline only by deleted dead signing sites, each named in the wave's gate record.
- [ ] AC-53: Commit order holds: renormalize before `fmt:`, the R10 fixes before the R11 relocation, and better-sqlite3 13 before the Node 26 switch.
- [ ] AC-54: Every finding closed in the phase is marked fixed with its commit in `.planning/audit/findings/`, and `.planning/audit/tools/check.ts` passes.

Must-NOT (negative criteria; see Prohibitions)
- [ ] AC-55: No commit except a `behavior:` commit (the CLEAN-05 one, or one of the seven review fixes approved on cards OD-77 and OD-78) changes or re-records a golden-master recording (P1).
- [ ] AC-56: The knip config has no ignore entries for `src/` or `scripts/` code; only entry points are declared (P2).
- [ ] AC-57: Apart from the hash-verified Ignition move, no file under `data/`, `.env*` or the Ignition record is deleted or changed (P3).
- [ ] AC-58: No transaction is sent, and no Hardhat or Ignition command runs against mainnet, Sepolia or any real network, during the phase (P4).
- [ ] AC-59: Fork and Hardhat child processes never receive `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY` or the real `.env` (P5).
- [ ] AC-60: No signing site is added, and no signing happens outside `withNonceLock` (P6).
- [ ] AC-61: `npm audit` 0 is not reached by suppression: no `audit-level` setting and no ignore list (P7).
- [ ] AC-62: The alert wording claims nothing beyond the gating check's verdict, for example never "Verified safe" (P8).
- [ ] AC-63: The live production DB file is never opened, migrated or written by phase work (P9).
- [ ] AC-64: Node is never switched machine-wide (`nvm use`); Node 26 runs by absolute path (P10).
- [ ] AC-65: No value from the real `.env` appears in `.env.example` (P11).
- [ ] AC-66: No test run loads the real `.env` (P12).

## Edge Coverage

**Coverage:** 43/43 applicable edges resolved · 0 unresolved (27 covered by explicit acceptance criteria, 16 dismissed with reason; engine floor 36 rows, 4 unclassified, plus 7 added)

| Category | Requirement | Status | Resolution / Reason |
|----------|-------------|--------|---------------------|
| adjacency | R1 | ⛔ dismissed | Renormalize works file by file; there is no merging or touching semantics |
| empty | R1 | ⛔ dismissed | Renormalizing an empty file does nothing |
| encoding | R1 | ✅ covered | AC-02 (only line endings change), AC-03 (Ignition record hash-matches the manifest) |
| ordering | R1 | ⛔ dismissed | Per-file operation; output order has no meaning |
| concurrency | R1 | ⛔ dismissed | One git command; an interrupted run commits nothing and a re-run is safe |
| idempotency (added) | R1 | ✅ covered | AC-04 |
| encoding: binary (added) | R1 | ⛔ dismissed | No binary files are tracked, and no .bat/.cmd/.ps1 files that need CRLF exist (checked 2026-12-08) |
| unclassified | R2 | ✅ covered | AC-06 (excluded paths, including recordings and lockfiles), AC-07 (idempotent, check passes), AC-08 |
| concurrency | R3 | ⛔ dismissed | Static file deletion; nothing runs in parallel |
| reachability (added) | R3 | ✅ covered | AC-11 (dynamic and `vi.mock` callers checked before deletion) |
| unclassified | R4 | ✅ covered | AC-12 (scope `src/` + `scripts/`, type-only imports counted) |
| adjacency | R5 | ✅ covered | AC-14 (one entry point importing another: the second load does nothing) |
| empty | R5 | ✅ covered | AC-13 (no non-entry module calls dotenv) |
| ordering | R5 | ⛔ dismissed | "First import" is itself the ordering rule; AC-13 checks it |
| isolation (added) | R5 | ✅ covered | AC-15 (real `.env` never loaded under tests) |
| unclassified | R6 | ✅ covered | AC-17 (text follows the verdict), AC-18 (recording diff limited to the alert line and log field) |
| concurrency | R7 | ⛔ dismissed | One-off file operations |
| data loss (added) | R7 | ✅ covered | AC-21 (copy with hash before removal), AC-22 (worktrees with work are listed, not removed) |
| adjacency | R8 | ✅ covered | AC-24 (templated per-chain keys expanded over ETH/BSC/BASE/ARB) |
| empty | R8 | ✅ covered | AC-24, AC-25 (scope fixed; test-only keys stay in `test/.env.test`) |
| ordering | R8 | ⛔ dismissed | Key order in `.env.example` has no meaning |
| concurrency | R9 | ⛔ dismissed | Single pre-commit run |
| staged vs working (added) | R9 | ✅ covered | AC-26 |
| adjacency | R10 | ✅ covered | AC-28 (mandatory precondition fails; any other skip names its reason) |
| empty | R10 | ✅ covered | AC-28 (a run with zero executed tests fails) |
| ordering | R10 | ✅ covered | AC-30, AC-53 (fixes land before the relocation) |
| concurrency | R10 | ✅ covered | AC-29 (a stray node on 127.0.0.1:8545 trips the gate) |
| isolation (added) | R10 | ✅ covered | AC-27 (child env has no keys even if the parent shell sets them) |
| unclassified | R11 | ✅ covered | AC-35 (metadata hash included, so source names stay unchanged), AC-34 (offline read of the moved record), AC-33 (no root Hardhat), AC-32 (package installs cleanly) |
| empty | R12 | ✅ covered | AC-38 (`main` removed; `packageManager` npm major matches CI) |
| encoding | R12 | ⛔ dismissed | Plain JSON config; no text-encoding question |
| empty | R13 | ✅ covered | AC-38, AC-40 (exact version in `.nvmrc`, which CI reads), AC-41 |
| encoding | R13 | ⛔ dismissed | Plain config text; no encoding question |
| adjacency | R14 | ✅ covered | AC-44 (at most one major per commit; minor and patch bumps may share a commit) |
| empty | R14 | ✅ covered | AC-44 (a transitive vulnerability with no upstream fix is resolved by a named `overrides` entry), AC-61 |
| ordering | R14 | ⛔ dismissed | Dependency order in package.json has no meaning |
| adjacency | R15 | ⛔ dismissed | Only `npm ci` is in scope; the install variants are not a boundary |
| empty | R15 | ⛔ dismissed | An emptied `.npmrc` is deleted; nothing else to resolve |
| ordering | R15 | ⛔ dismissed | No ordering semantics in install flags |
| concurrency | R16 | ✅ covered | AC-48 (copy made with SQLite's backup function, or with the WAL/SHM files, while nothing writes), AC-49 (live file unchanged) |
| adjacency | R17 | ✅ covered | AC-50 (the `behavior:` commit contains only CLEAN-05) |
| empty | R17 | ✅ covered | AC-50 (no recording change in any other commit) |
| ordering | R17 | ✅ covered | AC-53 |

## Prohibitions (must-NOT)

**Coverage:** 12/12 applicable prohibitions resolved · 0 unresolved (8 test, 4 judgment). Canon referrals, not minted here: overriding a dependency to a forked or untrusted package is supply-chain canon (owned by Phase 31 CI-03 and `/gsd-secure-phase`); committed secrets in general are canon (Phase 31 gitleaks); P11 covers only the `.env.example` case.

| Prohibition (must-NOT statement) | Requirement | Status | Verification / Reason |
|----------------------------------|-------------|--------|------------------------|
| P1: MUST NOT change or re-record any golden-master recording in a non-`behavior:` commit; a trace diff halts the wave (D-STOP-THE-LINE) | R2, R3, R14, R17 | resolved | test: `npm run check:commits` over the phase range (AC-55) |
| P2: MUST NOT reach knip zero by adding ignore entries for `src/` or `scripts/` code | R3 | resolved | test: knip config inspection (AC-56) |
| P3: MUST NOT delete or modify `data/`, `.env*` or the Ignition record, apart from the hash-verified move | R7, R11 | resolved | test: before/after sha256 check (AC-57) |
| P4: MUST NOT send a transaction or run any Hardhat or Ignition command against a real network (mainnet, Sepolia) during the phase | R11 | resolved | judgment (AC-58) |
| P5: MUST NOT pass `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY` or the real `.env` to fork or Hardhat child processes | R10, R11 | resolved | test: child-env test (AC-27, AC-59) |
| P6: MUST NOT add a signing site or move signing outside `withNonceLock` | R14, R17 | resolved | test: `npm run check:census` (AC-60) |
| P7: MUST NOT reach `npm audit` 0 by suppressing findings (`audit-level`, ignore lists) | R14 | resolved | test: config inspection plus a plain `npm audit --omit=dev` (AC-61) |
| P8: MUST NOT word the alert to claim more than the gating check's verdict | R6 | resolved | judgment (AC-62) |
| P9: MUST NOT open, migrate or write the live production DB file | R16 | resolved | test: live-file hash and modified time unchanged; rails refuse the live path (AC-49, AC-63) |
| P10: MUST NOT switch Node machine-wide (`nvm use`); Node 26 runs by absolute path | R13 | resolved | judgment (AC-64) |
| P11: MUST NOT copy any real value from `.env` into `.env.example` | R8 | resolved | judgment (AC-65); a mechanical check would have to read the real `.env` under test, which P12 forbids |
| P12: MUST NOT load the real `.env` during a test run | R5 | resolved | test: SAFE-02 rails dotenv probe (AC-15, AC-66) |

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes                              |
|--------------------|-------|------|--------|------------------------------------|
| Goal Clarity       | 0.90  | 0.75 | ✓      | Measurable end state per requirement |
| Boundary Clarity   | 0.88  | 0.70 | ✓      | Orphaned findings routed, Ignition home, dashboard reach and roadmap edits ruled |
| Constraint Clarity | 0.80  | 0.65 | ✓      | Node 26 ruled; order constraints; DB-copy method |
| Acceptance Criteria| 0.88  | 0.70 | ✓      | 66 pass/fail criteria, 12 of them must-NOT |
| **Ambiguity**      | 0.13  | ≤0.20| ✓      | 0.17 at the gate (after round 3) |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1 | Researcher | What Node does the project run on when Phase 25 ends? (Today 22.16.0; the roadmap says `engines` ≥ 24.12) | Operator asked about Node 26; answered in round 2 and chat |
| 1 | Researcher | Where do the six orphaned fork-test findings go (the first fork run moved to Phase 24)? | Split by risk: AUD-TESTI-017, -021 and -024 fixed in Phase 25 before the relocation; -019, -022 and -023 to Phase 28 |
| 1 | Researcher | What should the CLEAN-05 alert show instead of the constant? | The real verdict from the gating result, in the alert line and the decision-log field; constant deleted |
| 2 | Simplifier | Node 26 facts (LTS dates, better-sqlite3 13 works on any Node, not installed) | Operator asked for the explanation; given in chat |
| 2 | Simplifier | Do AUD-ROOT-004 (`.env.example` drift) and AUD-SCRIPTS-010 (`check-empty-files.sh`) belong in Phase 25? | Both in Phase 25, including the `.env.example` sync test |
| chat | Researcher | Final runtime for Phase 25 | Straight to Node 26 ("I don't care about a two major jump") |
| 3 | Boundary Keeper | Where does the Ignition deployment record live after the contracts move? | Moves into the package, hash-verified against SAFE-01; `backup-state.ts` and the fixture follow it |
| 3 | Boundary Keeper | How to reflect the Node 26 ruling in the roadmap (OD-13, CI-04's 24 + 26 matrix)? | Record OD-13 as ruled (Node 26); CI-04 tests Node 26 only |
| 3 | Boundary Keeper | How far does Phase 25 reach into `dashboard/`? | Format only; dashboard dependencies, audit and knip stay in Phase 29 |
| gate | — | Ambiguity 0.17 ≤ 0.20: write the spec? | Yes |
| 5.5 / 5.6 | Failure Analyst | 36 edge rows from the engine plus 7 added; 12 must-NOT candidates after the precision pass | Operator accepted every proposed resolution ("accept") |

---

*Phase: 25-behavior-neutral-cleanup-dependencies*
*Spec created: 2026-12-08*
*Next step: /gsd-discuss-phase 25 — implementation decisions (wave and plan layout, cycle and knip tool choice, package layout inside `contracts/`, the CLEAN-05 decision card)*
