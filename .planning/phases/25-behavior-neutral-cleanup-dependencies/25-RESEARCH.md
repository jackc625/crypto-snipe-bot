# Phase 25: Behavior-Neutral Cleanup & Dependencies - Research

**Researched:** 2026-12-08
**Domain:** Repo hygiene (line endings, formatter, dead code, import cycles, env loading), Hardhat 2 package relocation, npm dependency upgrades, Node 26 runtime switch
**Confidence:** HIGH for versions, audit resolution, cycle/knip baselines, env-load inventory and touch lists (all measured on this repo today). MEDIUM for the Node 26 behaviour of ts-node, the rails and Hardhat (not installed here, so not run).

<user_constraints>
## User Constraints (from CONTEXT.md)

The 17 requirements are locked in `25-SPEC.md` (66 acceptance criteria, 12 prohibitions). CONTEXT.md does not repeat them, and downstream agents must read `25-SPEC.md` before planning or implementing.

### Locked Decisions
(Copied verbatim from 25-CONTEXT.md `<decisions>`.)

#### Process
- **D-01 (operator, 2026-12-08):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's order constraints (renormalize before `fmt:`; R10 before R11; better-sqlite3 13 before Node 26) and the full gate at the end of each wave (SPEC Constraints). No plan-count guidance is given; if many plans are justified, many is fine.
- **D-02 (operator, 2026-12-08):** No extra machinery. The process is Phase 24's D-120 as it stands:
  - A failing test comes first where a bug is fixed: CLEAN-05, R9 empty-file check, R10 fork-harness fixes.
  - Each change runs its own tests, and the full gate runs once per wave.
  - The safety rails and stop rules (D-STOP-THE-LINE) are unchanged.
  - There are no added per-commit or per-bump test runs (none after the ethers/ws/axios bumps either), no test matrices and no revert/redo proofs.
  - Cutting machinery never cuts scope: all 17 requirements stand.

#### Env-first loading (R5)
- **D-03 (from Phase 24 D-53):** Env-first loading keeps today's behavior.
  - Today `src/utils/logger.ts:7` reads `LOG_LEVEL` before `.env` is loaded, so the `.env` value is ignored. It stays ignored until Phase 29. The mechanism is the planner's.
  - The researcher lists every other value read at module load that would change once `.env` loads first. Each one keeps today's behavior.
  - Any change in what a module sees at load time is a trace change under D-STOP-THE-LINE.

#### CLEAN-05 alert (R6)
- **D-04 (operator, 2026-12-08):** In both the V2 and V3 New-Token alerts, the honeypot line reads `Honeypot check: passed (<method>)`.
  - `<method>` is the gating result's `evidence.method` (`on-chain-contract` or `eth_simulateV1`).
  - The alert builder renders `failed (<method>)` for `unsafe` and `unknown (<method>)` for `unknown`, so AC-17's test can pass each verdict.
  - It replaces `Honeypot: Yes/No`. The BuyTax/SellTax lines are unchanged.
- **D-05:** The decision log carries the same verdict and method as the alert. Its exact shape is the planner's call: nothing outside `src/bot.ts` and its tests reads `isHoneypot`. The `isHoneypot ||` term in both skip conditions (`src/bot.ts:2393`, `:2786`) goes with the constant.
- **D-06:** The CLEAN-05 decision card (new, in `.planning/audit/decisions/`) records D-04 and D-05 as the operator's ruling of 2026-12-08.
  - Fact (grep, 2026-12-08): the golden-master recordings under `test/realpath/recordings/` contain neither the alert text nor `isHoneypot`. "Honeypot" appears only in three `env/*_HONEYPOT_CHECKER_ADDRESS.json` files.
  - So the `behavior:` commit is expected to change no recording, and AC-17's new test carries the proof.

#### Contracts package & legacy scripts (R11)
- **D-07 (operator, 2026-12-08):** Delete `scripts/addLiquidity.ts` and `scripts/deploySepoliaTest.ts` in Phase 25.
  - This rules card OD-70 (proposed id SCRIPTS-03) for these two scripts only. `recover-sell-ladys.ts`, also on that card, stays with Phase 29.
  - Reason: both import `../artifacts/contracts/...` and only load today from stale gitignored build output. They sign with the bot's `PRIVATE_KEY` on `ALCHEMY_URL` (AUD-SCRIPTS-001), and they stop loading at all once the relocation removes the root `artifacts/`.
  - Their 10 unlocked script signing sites leave the census, each one named in the wave's gate record (AC-52).
  - AUD-SCRIPTS-001 is marked fixed with the deletion commit.
- Settled by the SPEC, not by a ruling:
  - Inside `contracts/`, every Solidity source keeps today's relative path (`contracts/contracts/*.sol`, `contracts/test/fixtures/contracts/*.sol`). AC-35's byte-identical bytecode includes the metadata hash, and that hash covers source unit names.
  - `scripts/deploy-honeypot-checker.ts` (spawns `npx hardhat ignition deploy`) moves into the package. `scripts/audit-honeypot-checker.ts` (plain ethers plus `src/chainRegistry`) stays at the root.
  - The package is standalone with its own lockfile (AC-32/AC-33), not an npm workspace.

#### Prod-DB copy for better-sqlite3 13 (R16)
- **D-08 (operator, 2026-12-08):** The copy is a fresh `npm run backup:state`, run by the operator with the bot off, from a one-line command the executor gives at that point.
  - Agents never read `data/`. The agent opens only that copy, reads it under better-sqlite3 12 and then 13, and compares schema version, `journal_mode` and the persisted kill-switch value.
  - The live-file sha256 and mtime check (AC-49) is likewise an operator one-liner, since it reads `data/`.

#### Cycle tool (R4)
- **D-09 (operator, 2026-12-08):** The cycle check uses dependency-cruiser.
  - It covers `src/` and `scripts/`, with `tsPreCompilationDeps: true` so type-only imports count. Dynamic imports count too: the `alphaDrop → bot` edge is an `await import('./bot')`.
  - Phase 25 starts the config with one no-circular rule, and Phase 27 extends the same config with its layer rules.
  - Fact (SPEC out of scope): dependency-cruiser, knip and Prettier run as npm scripts at the wave gates. Phase 25 adds no CI step; it changes only CI's Node version and install flag.

#### Node 26 (R13)
- **D-10 (operator, 2026-12-08):** The operator installs Node 26 with `nvm install <26.x.y>`, never `nvm use`, from a one-line command the executor gives at that point.
  - The executor then verifies the new `node.exe` by its absolute path, and checks that the default `node -v` (today the global 24) is unchanged.
  - The version is the current Node 26 LTS release at planning time, pinned exactly in `.nvmrc`.

### Claude's Discretion
(Copied verbatim from 25-CONTEXT.md.)
- The wave and plan breakdown (D-01).
- The env loader module and its once-only guard (dotenv 18 with `quiet: true` is locked by R14), and how `LOG_LEVEL` stays ignored (D-03).
- How the `alphaDrop → bot → telegramListener` cycle is broken, for example by passing the bot's handlers in. `.planning/research/SUMMARY.md` proposes extracting `src/anti-rug/registry.ts` for the anti-rug cycle.
- The knip config. It declares entry points only and has no ignore entries for `src/` or `scripts/` (P2).
- The decision-log field shape (D-05), and where the alert builder lives so AC-17 can call it.
- Prettier options within R2's scope, and internal file names inside `contracts/`.

### Traceability edits this phase makes (from CONTEXT.md)
- `25-SPEC.md` Boundaries: the two legacy scripts move from out of scope to in scope (D-07).
- ROADMAP Phase 29 and REQUIREMENTS HYG-03 wording: no longer list `addLiquidity.ts` / `deploySepoliaTest.ts`, if they name them.
- Card `.planning/audit/decisions/OD-70.json` (and `proposed/SCRIPTS-03.json`): D-07 ruling for the two scripts; `recover-sell-ladys.ts` part stays open.
- New CLEAN-05 card (D-06) and new OD-13 card (SPEC R13).
- `.planning/audit/census/signing-sites.json`: removed sites named (D-07 plus any dead `src/` site, e.g. `tokenSafety.ts` `simulateSell`).

### Deferred Ideas (OUT OF SCOPE)
None. The discussion stayed within phase scope. (`recover-sell-ladys.ts`, the rest of card OD-70, stays with Phase 29 as already planned.) SPEC out-of-scope list: `LOG_LEVEL` from `.env` (Phase 29); AUD-TESTI-019/-022/-023 (Phase 28); Flashbots library replacement DEPS-05 (Phase 29); axios → fetch (future); Hardhat 3, OpenZeppelin > 5.4.0, keystore key, AUD-CONTRACTS-001 (Phase 30); Vitest 5, ESLint 10, TS 7, `@types/node` major, ESM, CI matrix, SHA-pinned actions (Phase 26); dashboard deps, audit, knip, hardening (Phase 29); scripts audit HYG-03 and `recover-sell-ladys.ts` (Phase 29); domain restructure, layer rules, config module, env schema (Phase 27); blocking CI gates (Phase 31); any live or mainnet action and any Ignition deploy or verify (Phases 30 and 32).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description (REQUIREMENTS.md) | Research Support |
|----|-------------|------------------|
| CLEAN-01 | `.gitattributes` + renormalize in their own commit; Prettier (+ Tailwind plugin) in one `fmt:` commit in `.git-blame-ignore-revs` | §Line endings (the index is already all LF, so renormalize changes no file), §Prettier config (churn measured, scope globs, dashboard 2-space override), Pitfalls 1-3 |
| CLEAN-02 | Audited dead code removed; knip 0 unused files/exports/deps | §knip baseline (actual output today), §Dead-code inventory (vi.mock sites to remove), Pitfall 6 |
| CLEAN-03 | Both import cycles removed; cycle check | §dependency-cruiser baseline (3 reports = the 2 known cycles, no others), §Cycle edges and break options |
| CLEAN-04 (env part) | Env loads once, first import of every entry point | §D-03 inventory (LOG_LEVEL is the only value that changes; per-entry table), §Env loader pattern, Pitfall 4 (env-matrix recording conflict) |
| CLEAN-05 | Real honeypot verdict in the alert | §CLEAN-05 code map (constants, alerts, skip logs; AUD-BUY-009/-028 tests) |
| HYG-01 | Junk untracked; stale root files relocated | §Repo junk facts; ordering conflict with `backup-state.ts` (FIXED_REQUIRED includes `.bot-state.json.bak`) |
| HYG-02 | package.json metadata, `.nvmrc` | §Node 26 facts (26.14.0, npm 11.21.3), §Manifest target |
| HH-01 | `contracts/` package on Hardhat 2 | §Contracts relocation (touch list, exact-pin manifest that installs cleanly, AC-35 proof), Pitfalls 7-9 |
| DEPS-01 | `npm audit --omit=dev` 0 | §Audit resolution (each of the 11 findings; two `overrides` entries, proven in a scratch install) |
| DEPS-02 | Runtime deps at latest, one major per commit, uuid → `crypto.randomUUID()` | §Dependency matrix (2 majors: better-sqlite3, dotenv) |
| DEPS-03 | `npm ci` without `--legacy-peer-deps` | §Clean install (proven with npm 11.21.3 in scratch for both the root target and the contracts package) |
| DEPS-04 | Unused dev deps removed; `packageManager` + `engines` | §Manifest target; knip devDeps findings |
| DEPS-06 | better-sqlite3 13 verified on a prod-DB copy | §better-sqlite3 13 facts (N-API, no install script, `engines >=22`), §DEPS-06 procedure |
</phase_requirements>

## Summary

Phase 25 is mechanical, but several of its steps collide with the Phase 22-24 safety net in ways that are not obvious from the SPEC. The biggest is R5: moving `dotenv.config()` out of `src/config.ts` changes what the env-matrix golden master records. `test/realpath/recordings/env/VITEST.json` and `_baseline.json` record that importing the config module reads `VITEST` and loads `.env`. The `envMatrix` harness and its `vitestFlagChild.ts` fixture must change in the same commit, so they model "env loader, then config" and the recording bytes stay identical. If they don't, the cleanup commit changes a recording and `check:commits` halts the wave (D-STOP-THE-LINE). The same commit has to update `dotenvSrcSkip.test.ts` (the five gated sites), the `dotenvProbe`/`notifierProdPathProbe` probes, the AUD-DB-005 `logLevelOrder` fixture and `mainEntry.test.ts`.

The D-03 inventory is small and exact. `LOG_LEVEL` (`src/utils/logger.ts:7`) is the only value read before today's first `.env` load in any entry point. No other module evaluated before the first load reads env at load time, and every other pre-load read already uses the `.env`-merged env. `LOG_LEVEL` is not ignored everywhere, though. It is ignored in the bot, pause, resume, db-init, db-upgrade, capture-launch and deploy-honeypot-checker. It is honored in `scripts/preflight.ts` and `scripts/audit-honeypot-checker.ts`, where `.env` loads before the logger. A blanket "logger ignores `.env` LOG_LEVEL" would therefore change preflight. The mechanism has to keep each entry point's current behaviour.

Dependencies are solved and proven. The target root manifest (12 runtime deps at latest, no uuid, no Hardhat) installs with `npm ci` under npm 11.21.3 without `--legacy-peer-deps`. `npm ls --all` is clean, `npm ls ethers` shows one 6.17.0 with no invalid entry, and `npm audit --omit=dev` reports 0. That takes exactly two named `overrides` entries: `"@flashbots/ethers-provider-bundle": { "ethers": "$ethers" }` (the 6.7.1 peer pin) and `"ws": "$ws"` (ethers 6.17.0 pins `ws` 8.21.0, which is still vulnerable). The nested form `"ethers": { "ws": "$ws" }` did not take effect next to the flashbots entry, so don't use it. The contracts package installs cleanly only when every toolbox peer is pinned exactly at today's lock versions; floating peers pull `hardhat-ethers` 3.1.4, which needs hardhat ^2.28. Node 26's current LTS is **26.14.0** (2026-11-30), bundling **npm 11.21.3**.

**Primary recommendation:** Order the work as: gitattributes → junk + `backup-state` fix → R9 → R10 → R11 relocation (exact-pinned Hardhat 2.26.0 package) → `fmt:` commit → dead code / cycles / env-first (with the env-matrix harness updated in the same commit) → CLEAN-05 `behavior:` → deps (better-sqlite3 13 with the DEPS-06 copy check, then dotenv 18, then minors with the two overrides, then the `--legacy-peer-deps` removal) → Node 26 (one shared Node-floor helper replacing 22 hard-coded ABI-127 guards, `.nvmrc` 26.14.0, engines, packageManager `npm@11.21.3`, CI `node-version-file`).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Env loading (R5) | Process entry points (`src/main.ts`, runnable `scripts/*.ts`) | Shared env-loader module in `src/` | The first import decides what every later module sees. Only entry points may load. |
| Honeypot alert text (R6) | Bot buy path (`src/bot.ts`, V2/V3 handlers) | Pure alert-builder function | A pure builder lets AC-17 unit-test text against each verdict without the buy path. |
| Line endings / formatting (R1, R2) | Repo config (`.gitattributes`, `.prettierrc`, `.prettierignore`) | npm scripts | Repository-level; no runtime tier. |
| Dead code / cycles (R3, R4) | `src/` module graph | `knip.json`, `.dependency-cruiser.cjs` | Static analysis over the source graph. |
| Contracts tooling (R11) | Standalone `contracts/` npm package | Root fork harness (spawns Hardhat from the package) | Hardhat stays out of the bot's module system (AC-33). |
| Prod-DB verification (R16) | Operator (backup with bot off) | Agent reads the copy only | Agents never read `data/` (D-08). |
| Runtime version (R13) | `.nvmrc` → CI `setup-node`; one shared Node-floor check | `engines`, `packageManager` | A single source for the Node floor instead of 22 copies. |

## Standard Stack

### Core (root runtime, target versions; all verified with `npm view` on 2026-12-08)
| Library | Current → Target | Major? | Purpose / note |
|---------|---------|--------|---------|
| better-sqlite3 | 12.8.0 → **13.2.0** | YES | N-API since 13.0.0, prebuilds shipped inside the package, `engines.node >=22`, **no install script** (`gypfile: false`) [VERIFIED: npm registry `npm view better-sqlite3@13.2.0 scripts engines gypfile`] [CITED: github.com/WiseLibs/better-sqlite3/releases] |
| dotenv | 17.2.0 → **18.0.10** | YES | 18.0.0: injection log goes to stderr; tips, vault and preloading removed. `config()` now reads `DOTENV_PATH/OVERRIDE/ENCODING/QUIET/DEBUG/FAST` from `process.env`, with explicit options winning [CITED: github.com/motdotla/dotenv CHANGELOG] [VERIFIED: dotenv-18.0.10 tarball `dist/index.cjs` optionsFromEnv] |
| ethers | 6.16.0 → **6.17.0** | no | Pins `ws` **8.21.0** exactly (6.16.0 pinned 8.17.1) [VERIFIED: `npm view ethers@6.17.0 dependencies`]. Changelog: requestRate throttle (opt-in), 301/302 method preservation, ENS changes [CITED: ethers CHANGELOG] |
| axios | 1.10.0 → **1.22.0** (OD-3: stay 1.x) | no | Many security fixes; behaviour notes in Pitfall 12 [CITED: axios CHANGELOG] |
| express | ^5.2.1 → **5.3.0** | no | 5.3.0 requires `proxy-addr ^2.0.8`, `body-parser ^2.3.0`, `qs ^6.16.0` [VERIFIED: npm registry] |
| helmet | ^8.1.0 → **8.3.1** | no | Published 2026-12-08 |
| pino | ^10.3.1 → **10.4.0** | no | |
| ws | ^8.20.0 → **8.23.1** | no | Fixes GHSA "unbounded automatic pong responses" (<8.23.0) |
| cookie-parser 1.4.7, cors 2.8.6, telegram 2.26.22 | current | — | `telegram` is deprecated upstream ("archived… continues in teleproto"); out of scope, note only [VERIFIED: npm install warning] |
| @flashbots/ethers-provider-bundle | 1.0.0 (OD-2, keep) | — | peerDependencies `{ ethers: '6.7.1' }` [VERIFIED: npm registry] |
| uuid | 13.0.0 → **removed** | — | Single use `src/api/middleware/auth.ts:7,61` → `crypto.randomUUID()` |
| @types/express | moves to devDependencies only | — | Listed in both today |
| @openzeppelin/contracts | 5.4.0 → moves to `contracts/` package, exact `5.4.0` (OD-1) | — | Root knip already reports it unused |

### Supporting (new root dev tools)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| prettier | 3.10.2 (or 3.10.1, see Legitimacy) | Formatter | One `fmt:` commit; `npm run format` / `format:check` at gates |
| prettier-plugin-tailwindcss | 0.8.1 | Tailwind class sorting (v4 via `tailwindStylesheet`) | Applied only to `dashboard/src/**` via a Prettier `overrides` entry |
| knip | 6.54.0 (or ≥7-day-old 6.5x) | Unused files/exports/deps | Wave gates; `npm run knip` |
| dependency-cruiser | 18.9.1 (or 18.9.0) | Cycle check (`no-circular`) | Wave gates; `npm run check:cycles`. Supports TypeScript `>=2 <7` or `>=7.1` only; TS 7.0 is unsupported (it matters in Phase 26) [VERIFIED: its own `missing-tsc-transpiler` warning, run today] |

### Contracts package (`contracts/package.json`, exact pins = today's root lock, so bytecode cannot drift)
`hardhat 2.26.0`, `@nomicfoundation/hardhat-toolbox 6.1.0`, `hardhat-ignition-ethers 0.15.14`, `hardhat-ignition 0.15.16`, `ignition-core 0.15.15`, `hardhat-ethers 3.1.2`, `hardhat-chai-matchers 2.1.2`, `hardhat-network-helpers 1.1.0`, `hardhat-verify 2.1.0`, `@typechain/ethers-v6 0.5.1`, `@typechain/hardhat 9.1.0`, `typechain 8.3.2`, `chai 4.3.10`, `@types/chai 4.3.20`, `@types/mocha 10.0.10`, `hardhat-gas-reporter 2.3.0`, `solidity-coverage 0.8.17`, `@openzeppelin/contracts 5.4.0`, `ethers 6.16.0`, `ts-node 10.9.2`, `typescript 5.8.3`, `@types/node 22.19.15`, `dotenv` (18.0.10 recommended) [VERIFIED: versions read from root `package-lock.json`; this exact manifest ran `npm install` then `npm ci` with npm 11.21.3, `--legacy-peer-deps=false`, `npm ls --all` exit 0, in a scratch directory]

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Exact-pinned Hardhat 2.26.0 family | Latest Hardhat 2.30.0 + floating toolbox peers | Not a pure relocation. Hardhat sets the default `evmVersion` per release (2.26.0: `paris` for solc ≥0.8.20), so a newer 2.x may change bytecode and break AC-35 |
| `"ws": "$ws"` override | `"ethers": { ".": "$ethers", "ws": "$ws" }` | Also works (proven), but it hides the flashbots reason inside an ethers entry. Two flat named entries map 1:1 to the two reasons AC-44 requires in commit messages |
| dependency-cruiser | madge | D-09 locks dependency-cruiser |

**Installation (root, at the commit that adds the tools):**
```bash
npm install -D prettier@3.10.2 prettier-plugin-tailwindcss@0.8.1 knip@6.54.0 dependency-cruiser@18.9.1
```

## Package Legitimacy Audit

| Package | Registry | Age (latest release) | Downloads/wk | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| prettier | npm | 3.10.2 published 2026-12-03 | 207M | github.com/prettier/prettier | SUS (`too-new` only) | Flagged. Pin 3.10.1 (2026-11-12) to clear the age signal, or keep a human-verify checkpoint |
| prettier-plugin-tailwindcss | npm | 0.8.1, 2026-07-15 | 14.8M | github.com/tailwindlabs/prettier-plugin-tailwindcss | OK | Approved |
| knip | npm | 6.54.0 published today | 36.8M | github.com/webpro-nl/knip | SUS (`too-new` only) | Flagged. All 6.5x releases are under 8 days old; the human-verify checkpoint stays |
| dependency-cruiser | npm | 18.9.1 published today | 11.0M | github.com/sverweij/dependency-cruiser | SUS (`too-new` only) | Flagged. Pin 18.9.0 (2026-11-22) or keep the checkpoint |
| better-sqlite3 | npm | 13.2.0, 2026-11-14 | 18.7M | github.com/WiseLibs/better-sqlite3 | SUS (`too-new` only) | Required at latest by AC-44; checkpoint |
| axios / helmet / ws | npm | 2026-12-02 / 12-08 / 11-27 | 156M / 26M / 457M | official repos | SUS (`too-new` only) | Required at latest by AC-44; checkpoint |
| dotenv, ethers, express, pino | npm | ≥ 2026-10 | 5M-311M | official repos | OK | Approved |
| hardhat (pinned 2.26.0), @nomicfoundation/*, @openzeppelin/contracts 5.4.0 | npm | old pinned versions | — | official repos | OK / SUS (only the package's newest release is new) | The pinned versions are the ones installed today. No new code enters |

`npm view <pkg> scripts.postinstall` / `scripts.install` are empty for prettier, the Tailwind plugin, knip, dependency-cruiser and better-sqlite3 13.2.0 [VERIFIED: npm registry]. Every SUS verdict comes only from the age of the newest release. Each package is a long-established official project with millions of weekly downloads.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** prettier, knip, dependency-cruiser, better-sqlite3, axios, helmet, ws. Per protocol the planner adds a `checkpoint:human-verify` before installing them. Because D-02 rules out extra process, use **one** combined operator confirmation listing them, not one checkpoint per package.

## Architecture Patterns

### System Architecture Diagram (what changes at process start)

```
operator command (npm start / npm run <script> / ts-node scripts/X.ts)
        │
        ▼
entry point's FIRST import ──► env loader (once-guard; skip if VITEST truthy; dotenv 18 quiet:true,
        │                         explicit path=<cwd>/.env, override:false)
        │                         └─ legacy-order entries hold LOG_LEVEL back from process.env
        ▼
src/main.ts: parse args → wallet → process lock → DB-open probe → require('./bot')
        │                                                        │
        ▼                                                        ▼
scripts/*: their own logic (pause/resume → dashboard API;   bot.ts import chain: directEntry →
db-init/db-upgrade → DB; preflight → checks)                logger (reads LOG_LEVEL) → envNumber →
                                                            config (no dotenv any more) → … → db → notifier
```

### Recommended Project Structure (after the phase)
```
contracts/                    # standalone npm package (own package.json + package-lock.json)
├── contracts/                # FakeToken.sol, honeypot/HoneypotChecker.sol (paths unchanged inside the package)
├── test/fixtures/contracts/  # Honeypot.sol, RugPull.sol (same relative path → same source unit names)
├── ignition/modules/         # HoneypotChecker.ts
├── ignition/deployments/     # chain-1, chain-11155111 (byte-identical, -text)
├── ignition/.gitignore
├── scripts/deploy-honeypot-checker.ts
├── hardhat.config.ts
└── tsconfig.json             # so ts-node does not fall back to the root tsconfig.json
src/env/ (or src/utils/)      # env loader (planner names it)
knip.json, .dependency-cruiser.cjs, .prettierrc.json, .prettierignore, .git-blame-ignore-revs, .nvmrc
```

### Pattern 1: Env loader (R5): once-only, first import, today's gate semantics
**What:** One module calls dotenv; each entry point's first import triggers it. A module-level flag (or a `Symbol.for` global, which survives duplicate module instances) makes a second call a no-op (AC-14).
**Exact semantics that must be kept** (all verified in source this session):
- Gate: `if (!process.env.VITEST)`, the same truthiness as `src/config.ts:6`. `''` loads; `'0'`, `'abc'` and `'true'` skip. `VITEST.json` records exactly this per case.
- No override of shell values (dotenv's default).
- Path: today `dotenv.config()` resolves `<cwd>/.env`. Pass `path: path.resolve(process.cwd(), '.env')` and `override: false` explicitly. Since 18.0.0, `config()` reads `DOTENV_PATH`/`DOTENV_OVERRIDE` from the environment when the code passes no option (17.2.0's `config()` did not), so explicit options are what keep today's behaviour under any shell [VERIFIED: dotenv 18.0.10 `dist/index.cjs` `K(e)` merges `optionsFromEnv()` under explicit options].
- `quiet: true` (R14). Today's dotenv 17 prints a tip/injection line to stdout on unguarded calls; that console line disappears. It is not on the decision trace (recordings capture structured events, not dotenv's console).

**LOG_LEVEL (D-03):** keep today's per-entry behaviour (table in §D-03 inventory). Recommended mechanism: the loader takes one option, `holdBack: ['LOG_LEVEL']` (load the file into a private object, copy every key not already in `process.env` except the held-back keys). Entry points where `.env`'s LOG_LEVEL is ignored today use the holding variant (for example a side-effect module `env/loadLegacyLogOrder.ts`). `scripts/preflight.ts` and `scripts/audit-honeypot-checker.ts` use the plain variant. Phase 29 deletes the hold-back. Side-effect-only first imports (`import './env/load'`) survive Phase 26's ESM hoisting. A call statement placed after an `import` line would not.

```typescript
// Sketch (names are the planner's). Source of truth for options: dotenv 18.0.10 dist/index.d.ts
import * as dotenv from 'dotenv';
import * as path from 'node:path';
const DONE = Symbol.for('crypto-snipe-bot.envLoaded');
export function loadEnvOnce(opts: { holdBack?: readonly string[] } = {}): void {
    const g = globalThis as Record<symbol, unknown>;
    if (g[DONE]) return;                       // AC-14: a second load does nothing
    g[DONE] = true;
    if (process.env.VITEST) return;            // same truthiness as src/config.ts:6
    const fromFile: Record<string, string> = {};
    dotenv.config({ path: path.resolve(process.cwd(), '.env'), processEnv: fromFile, override: false, quiet: true });
    for (const [k, v] of Object.entries(fromFile)) {
        if (opts.holdBack?.includes(k)) continue;
        if (!(k in process.env)) process.env[k] = v;   // dotenv's no-override rule
    }
}
```

### Pattern 2: Alert builder (R6)
A pure exported function (e.g. `formatHoneypotLine(result: HoneypotResult): string`) plus V2/V3 alert builders that take the gating `HoneypotResult` and the other fields. The `method` union is `'on-chain-contract' | 'eth_simulateV1' | 'bytecode-scan'` [VERIFIED: src/utils/honeypot/types.ts:36]. The builder must render any member of the union, including `bytecode-scan`, even though D-04 names only the first two. Delete `const isHoneypot = false` at `src/bot.ts:2352` and `:2762`, and the `isHoneypot ||` term at `:2393` and `:2786` [VERIFIED: Read src/bot.ts:2352, 2391-2394, 2762, 2784-2787]. Alert lines today: V2 ``Honeypot: \`${isHoneypot ? "Yes" : "No"}\` `` at `:2391`, V3 the same at `:2784`.

### Pattern 3: Cycle breaks (R4)
dependency-cruiser today, with the config below, reports **3 violations over 125 modules / 431 dependencies**. They are the 2 known cycles and nothing else [VERIFIED: ran dependency-cruiser 18.9.1 with TypeScript 5.8.3 from a scratch install; repo unchanged]:
1. `anti-rug/detector → anti-rug/exitTrigger → exitEngine → anti-rug/detector`, plus the same loop entered through `anti-rug/dryRunOutcomes → exitEngine`. Edges: `src/exitEngine.ts:34` imports `registerAntiRugPosition` and `unregisterAntiRugPosition` from `./anti-rug/detector` (calls at :2060, :2077, :2206, :2232, :2371); `src/anti-rug/exitTrigger.ts:59` imports `executeFullSell, exitGiveUpMs`; `src/anti-rug/dryRunOutcomes.ts:26` imports `liveExitState, probePricePerToken`.
   - **Important for the design:** `registerAntiRugPosition` (detector.ts:986) is not just bookkeeping. It loads the LP baseline, alerts on a missing baseline, writes `positionRegistry`, calls `ensureChainState`, and then `await startChainAntiRugListener(ctx)` (or `noteBootCheckpoint` when `deferArm`). `unregisterAntiRugPosition` (:1093) touches `forgetRugEvents`, `pendingEscapes` and `stopEscapeTickerIfIdle`. A `registry.ts` that is a true leaf must therefore hold the registry plus the per-position state those two functions mutate. The listener start must not be reachable from `registry.ts`: either exitEngine performs the arm step through a path that does not lead back to exitEngine, or the arm moves to the callers. SUMMARY.md's rule: "static imports for safety-critical edges (extract a leaf, never runtime-register a callback)".
2. `alphaDrop → bot → telegramListener → alphaDrop`. Edges: `src/alphaDrop.ts:55,66` (`await import('./bot')` for `handleNewPairForChain`, `handleNewV3PoolForChain`, `v3LiquidityGate`); `src/telegramListener.ts:9` imports `handleAlphaDropForChain`; `src/bot.ts` imports `telegramListener`. Passing the bot's handlers into `startTelegramListener(...)` (composition root) removes the dynamic import edge. The handlers are the same function objects as the already-loaded module's, so behaviour is identical. Realpath tests that call these functions directly need the new parameter.

```javascript
// .dependency-cruiser.cjs (the exact config run today, minus the scratch path)
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error',
      comment: 'CLEAN-03: no import cycle in src/ or scripts/, type-only and dynamic imports included.',
      from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    includeOnly: '^(src|scripts)/',
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    exclude: { path: '\\.d\\.ts$' },
  },
};
// npm script: "check:cycles": "depcruise --config .dependency-cruiser.cjs src scripts"
```
[CITED: github.com/sverweij/dependency-cruiser/blob/main/doc/options-reference.md (tsPreCompilationDeps, tsConfig, doNotFollow)]

### Pattern 4: knip config (R3, AC-56: entry points only)
```json
{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "entry": ["src/main.ts", "scripts/*.ts", "scripts/*.cjs", "test/rails/*.cjs", "test/rails/probes/*.{ts,cjs}"],
  "project": ["src/**/*.ts", "scripts/**/*.{ts,cjs}", "test/**/*.{ts,cjs}"]
}
```
`project` keeps `dashboard/` (Phase 29) and `contracts/` (own package) out without any `ignore` entry. The vitest plugin adds test files, setupFiles and globalSetup automatically. **knip output today with this config** [VERIFIED: ran knip 6.54.0 read-only from a scratch install]:
- Unused files: `src/utils/pairDiscovery.ts`, `src/utils/safetyProviders/types.ts`
- Unused dependencies: `@openzeppelin/contracts`. Unused devDependencies: `@types/express`, `@types/uuid`, `pino-pretty`
- Unresolved import: `test/realpath/triage/AUD-BUY-032.test.ts` → `../../../src/utils/safetyProviders/honeypotIs` (a deliberate dynamic import of a deleted module; rewrite it as an `fs.existsSync` absence check)
- 18 unused exports: `anti-rug/events.ts` (4 event constants), `raceTelemetry.ts` (2), `api/emergencyJob.ts jobView`, `routes/controls.ts EMERGENCY_PAUSED_BY`, `ws/broadcaster.ts removeClient`, `chainStop.ts stoppedChainNames`, `telegramListener.ts TELEGRAM_PROCESSED_CAP, telegramSourceAllowed`, `amounts.ts isSellSide`, `dbPath.ts assertCurrentAndNoPendingUpgrade`, `dbSchema.ts LEGACY_JSON_STATE_FILE, LegacyJsonUnreadableError`, `envNumber.ts` (6), `gasManager.ts getGasOptionsForChain`, `honeypot/bytecodeScan.ts` (4), `notifier.ts MAX_ALERT_TEXT, boundAlertText`, `positionDex.ts _resetPositionDexForTesting`, `redact.ts MIN_SECRET_VALUE_LENGTH`, `safetyProviders/unicrypt.ts unicryptV2Locker`, `walletNonceScan.ts SCAN_BLOCKS_PER_CHECK`
- 5 unused exported types (`emergencyJob` ×2, `DbIdentity`, `EnvProblem`/`EnvEffectiveValue`, `HoneypotEvidence`, `IgnoredReason`)

Fix for unused exports: drop the `export` keyword. That is behaviour-neutral, and a test that reaches a member by string fails in the suite. Do not use `ignoreExportsUsedInFile`, because it amounts to an ignore rule. The audited legacy `tokenSafety` functions, `gasManager`, `raceTelemetry` and the `exitManager` overloads are not flagged today only because their own tests import them. Deleting the tests together with the code keeps knip at 0. After R11, the Hardhat-family peer dev deps (typechain, chai, mocha types…) become unused at the root, matching DEPS-04's list. A `knip --production` run lists the code that only tests keep alive (42 exports). It is useful as a cross-check, not as the gate.

### Pattern 5: Prettier (R2)
```json
{
  "printWidth": 160,
  "tabWidth": 4,
  "singleQuote": true,
  "trailingComma": "all",
  "endOfLine": "lf",
  "overrides": [
    { "files": ["dashboard/src/**/*.{ts,tsx,css}"],
      "options": { "tabWidth": 2, "plugins": ["prettier-plugin-tailwindcss"], "tailwindStylesheet": "./dashboard/src/index.css" } }
  ]
}
```
- Measured style: 703/731 root TS files are 4-space-indented and 0 are 2-space; imports are 3,843 single-quoted vs 67 double-quoted. All 50 dashboard files are 2-space with single quotes [VERIFIED: measured on HEAD blobs].
- Measured churn on HEAD blobs (`src`, `scripts`, `test`, root `*.ts`, 767 files, 198,867 lines): printWidth 120 → 681 files, +71,694/−31,664 lines; printWidth 160 → 627 files, +41,293/−25,305 lines. Width is the operator-visible tradeoff. 160 roughly halves the churn.
- Tailwind v4: `tailwindStylesheet` points at the CSS entry (`dashboard/src/index.css` starts with `@import "tailwindcss";`). Relative paths resolve against the Prettier config file's folder. Tailwind itself is resolved from the formatted file's folder, so `dashboard/node_modules/tailwindcss` (4.2.2) must be installed for deterministic class order [CITED: tailwindlabs/prettier-plugin-tailwindcss configuration docs]. Dry run today on `dashboard/src` with the plugin: no errors, 52 files would change [VERIFIED].
- Prettier 3 skips `.gitignore`d files by default (`--ignore-path` defaults to `[.gitignore, .prettierignore]`), so the 38 stale ignored `dashboard/src/**/*.js` files are never touched [CITED: prettier 3.0 release notes / cli-options].
- Scope via explicit globs in the npm script. Markdown, YAML and JSON are not "root code", and `.github/workflows/test.yml` is parsed by `test/unit/ci/workflowLimits.test.ts`:
  `"format": "prettier --write \"src/**/*.ts\" \"scripts/**/*.{ts,cjs}\" \"test/**/*.{ts,cjs}\" \"*.{ts,mjs,cjs}\" \"dashboard/src/**/*.{ts,tsx,css}\""` and `format:check` with `--check`.
- `.prettierignore`: `contracts/`, `.planning/`, `ignition/`, `test/fork/fixtures/`, `test/realpath/recordings/`, `test/fixtures/contracts/`, `data/`, `.env*`, `**/package-lock.json`. If `fmt:` lands **before** R11, also exclude `hardhat.config.ts` and `scripts/deploy-honeypot-checker.ts`, so the relocation stays a byte-pure move.
- `.git-blame-ignore-revs` must be a **separate follow-up commit**, because a commit cannot contain its own SHA (AC-05).

### Pattern 6: Contracts package (R11)
- Hardhat 2 source unit names are paths relative to the config folder, so `contracts/contracts/...` and `contracts/test/fixtures/contracts/...` keep `contracts/...` and `test/fixtures/contracts/...`. The custom `TASK_COMPILE_SOLIDITY_GET_SOURCE_PATHS` subtask uses `path.resolve(__dirname, "test/fixtures/contracts")` and moves unchanged.
- Hardhat 2.26.0 resolves the default `evmVersion` to `"paris"` for solc ≥0.8.20 and the optimizer to `{enabled:false, runs:200}` [VERIFIED: node_modules/hardhat/internal/core/config/config-resolution.js:259-266]. Pin hardhat **exactly** 2.26.0.
- Hardhat 2.26.0's supported list is `["^20.0.0", "^22.0.0", "^24.0.0"]`, and it deliberately does **not** warn on newer even majors, so it prints no warning on Node 26 [VERIFIED: node_modules/hardhat/internal/cli/constants.js:4 and is-node-version-to-warn-on.js]. Whether it runs correctly on Node 26 is untested (Assumption A4).
- `dotenv.config()` in the config resolves `<cwd>/.env`. Run from `contracts/`, that would be `contracts/.env`, which does not exist, so deploy and verify would silently lose `DEPLOY_PRIVATE_KEY`/RPC URLs. Pass `path: path.resolve(__dirname, '..', '.env')` to keep today's single root `.env` (AC-24 counts the contracts config's keys in the root `.env.example`). Under the fork harness (R10, AC-27) skip dotenv entirely.

### Anti-Patterns to Avoid
- **A shim at old paths** (`ignition/`, `hardhat.config.ts`, `artifacts/`): D-ROLLBACK forbids it, and shims also defeat `vi.mock` identity.
- **Dropping LOG_LEVEL for every entry point:** this changes `npm run preflight` and `audit-honeypot-checker` output (they honor it today).
- **Making env-free scripts load `.env`:** `verify-prod-untouched.ts`, `forensic-db.ts`, `fork-capture.ts`, `nac01-exact-value-check.ts`, `backup-state.ts` and the `check-*` tools deliberately never load `.env` (their headers say so). See Open Question 1.
- **A floating-peer contracts manifest:** fails `npm ci` with ERESOLVE (observed: `hardhat-ethers@3.1.4` needs hardhat ^2.28).
- **The nested `"ethers": {"ws": "$ws"}` override next to the flashbots override:** observed to leave `ethers → ws@8.21.0` in place.

## D-03 Inventory: every value whose load-time read would change under env-first

**Method:** an AST scan of every `src/` and `scripts/` file for `process.env` reads outside function bodies; a static CommonJS evaluation-order walk per entry point (each file transpiled with the repo's compiler options, top-level `require` order, DFS); and a full reachability walk (static, in-function `require`, dynamic `import()`) [VERIFIED: tooling run this session; outputs quoted below].

**General rule (exact):** env-first changes a value only for a key that is (a) absent from the shell env, (b) present in `.env`, and (c) read before that process's current first `dotenv.config()`. dotenv never overrides keys already set, so everything read after today's first load is unchanged.

**Module-load reads anywhere in src/scripts** (AST scan; nothing else reads env at module scope): `src/config.ts:6` VITEST, `:250-252` ETH_RPC_URL/ALCHEMY_URL/BSC_RPC_URL, `:258` NETWORK, `:286` PRIVATE_KEY, `:318` PARTIAL_SELL_TARGETS (plus `readEnvNumber` calls in `CONFIG`); `src/utils/db.ts:14,16` VITEST, DB_PATH; `src/utils/logger.ts:7` LOG_LEVEL; `src/utils/notifier.ts:17,21` VITEST, TELEGRAM_BOT_TOKEN; `scripts/deploy-honeypot-checker.ts:62,75,96`; `scripts/pause.ts:33`, `scripts/preflight.ts:41`, `scripts/resume.ts:30` (VITEST gates).

| Entry point | Today's first `.env` load | Evaluated before it, with load-time env reads | Values that change under env-first | LOG_LEVEL from `.env` today | How today's behaviour is kept |
|---|---|---|---|---|---|
| `src/main.ts` → `src/bot.ts` | `src/config.ts:6`, during `require('./bot')`. `main.ts:236-242` `readStartEnv` reads `.env` into a private object; `process.env` is untouched before the lock [VERIFIED: Read main.ts:236-242] | Bot eval order: 1 `guards/directEntry.ts` (reads no env, per its header) → 2 `utils/logger.ts` (**LOG_LEVEL**) → 3 `utils/envNumber.ts` (definitions only) → 4 `config.ts`. Pre-lock runtime reads (`VITEST`, `PRIVATE_KEY`, `ENABLED_CHAINS`, `DB_PATH`) already use the merged env. `processLock` reads only `os.homedir()` (USERPROFILE/HOME, always in the shell) | **LOG_LEVEL only** | Ignored | Hold LOG_LEVEL back |
| `scripts/pause.ts`, `scripts/resume.ts` | `pause.ts:33` / `resume.ts:30` (VITEST-gated, after imports) | `utils/logger.ts` (LOG_LEVEL) | LOG_LEVEL only (dashboard URL/key reads are after the load) | Ignored | Hold back |
| `scripts/db-init.ts` | `:125`, inside `main()` (gated) | `repoRoot`, `logger` (LOG_LEVEL), `dbSchema`, `dbPath`. No env read before `:125` at runtime | LOG_LEVEL only | Ignored | Hold back |
| `scripts/db-upgrade.ts` | `:195`, inside `main()` after `assertRuntime()` (gated, `quiet:true`) | `repoRoot`, `logger` (LOG_LEVEL), `dbSchema`, `dbPath`, `dbUpgrade`, `processLock`. Nothing reads env before `:195` | LOG_LEVEL only. Note: its `backup-state` child gets `env: process.env` (`:140`), so a held-back LOG_LEVEL also stays out of that child. backup-state reaches no logger, so the effect is nil | Ignored | Hold back |
| `scripts/capture-launch.ts` | `:68` (**unguarded**) | `logger` (LOG_LEVEL), `abis` | LOG_LEVEL only | Ignored | Hold back |
| `scripts/deploy-honeypot-checker.ts` (moves to `contracts/`) | `:38` (unguarded) | `logger` (LOG_LEVEL) | LOG_LEVEL only | Ignored | Hold back |
| `scripts/preflight.ts` | `:41` (gated), before any `src/` load (stage 2 `require`s at :71-:159) | `envNumber` only (definitions) | none | **Honored** | Plain load (no hold-back) |
| `scripts/audit-honeypot-checker.ts` | `:11` `import 'dotenv/config'` (first import, unguarded) | none | none | **Honored** (reaches logger via chainRegistry → config) | Plain load. Already env-first; just switch to the shared loader |
| `scripts/telegram-login.ts`, `scripts/recover-sell-ladys.ts` | `:21` / `:18` (unguarded) | the `telegram` / `ethers` libraries only; no repo module | none | n/a (no logger) | Plain load |
| `scripts/addLiquidity.ts`, `scripts/deploySepoliaTest.ts` | — | — | — | — | Deleted (D-07) |

**Side changes that are not load-time values but need care:**
- Four scripts call `dotenv.config()` **unguarded** today (capture-launch, telegram-login, recover-sell-ladys, deploy-honeypot-checker; and `dotenv/config` in audit-honeypot-checker). The shared loader's VITEST gate makes them skip `.env` under VITEST. Only test processes are affected, and the rails already block `.env` there. Name it in the commit body.
- `scripts/db-upgrade.ts` and `db-init.ts` load `.env` *after* `assertRuntime()`. Moving the load to the first import means `.env` loads before the runtime refusal. Neither function reads env, so nothing observable changes.
- `src/config.ts` validates its required vars at load and calls `process.exit(1)`. Unchanged: it reads `process.env`, which the loader filled first.

## Line endings facts (R1)
- **The index is already all LF:** `git ls-files --eol` gives `i/lf` 2,972, `i/none` 3 (empty `.gitkeep`s), `i/-text` 1 (`.DS_Store`, which R7 removes). There are 0 `i/crlf`. So `git add --renormalize .` stages no file change, and the renormalize commit holds `.gitattributes` only (AC-02 holds trivially) [VERIFIED].
- **Working copies:** 427 are `w/crlf` (because of `core.autocrlf=true` from `C:/Users/jackc/.gitconfig`), and 3 are `w/mixed` (`src/anti-rug/allowlist.ts`, `test/integration/dbGuards.test.ts`, `test/realpath/triage/AUD-BUY-051.test.ts`). All 11 tracked `ignition/deployments/**` files are `w/lf` today [VERIFIED]. Under `eol=lf`, CRLF working copies make `prettier --check` fail locally (AC-07) until the working tree is rewritten. After the `.gitattributes` commit on a clean tree, run `git checkout-index --force --all` (it rewrites tracked files from the index with the new attributes; ignored `data/`/`.env` are untouched), then confirm `git ls-files --eol | grep -c w/crlf` = 0. Gitattributes `eol` overrides `core.autocrlf` for text files [ASSUMED: standard git semantics, not re-cited this session].
- Rule text (AC-01): `* text=auto eol=lf`, `ignition/deployments/** -text` (→ `contracts/ignition/deployments/** -text` in the R11 commit), and keep `.planning/intel/** text eol=lf`.

## Contracts relocation touch list (R11) and AC-35 proof

**Move (git mv, byte-identical):** `contracts/FakeToken.sol` → `contracts/contracts/FakeToken.sol`; `contracts/honeypot/HoneypotChecker.sol` → `contracts/contracts/honeypot/…`; `test/fixtures/contracts/{Honeypot,RugPull}.sol` → `contracts/test/fixtures/contracts/`; `hardhat.config.ts` → `contracts/hardhat.config.ts`; `ignition/modules/HoneypotChecker.ts`, `ignition/.gitignore`, `ignition/deployments/**` (11 files) → `contracts/ignition/…`; `scripts/deploy-honeypot-checker.ts` → `contracts/scripts/`.

**Edit (paths):**
| File | Change |
|---|---|
| `test/fork/setup.ts:19,24` | `execSync('npx hardhat compile --quiet', …)` and `spawn('npx', ['hardhat','node',…])` get `cwd: <repo>/contracts` [VERIFIED: Read setup.ts:17-28] |
| 6 fork tests: `captureRehearsal:111`, `exitStatePersistence:86`, `honeypotChecker:89`, `honeypotMultiAmount:89`, `realLaunchReplay:132`, `snipeLifecycle:55` (+ `phase24/forkKit.ts:321` comment) | `../../artifacts/contracts/...` → `../../contracts/artifacts/contracts/...` |
| `scripts/backup-state.ts:194,200` | `IGNITION_ROOT = 'ignition/deployments'`, `CHAIN1_JOURNAL = 'ignition/deployments/chain-1/journal.jsonl'` → `contracts/ignition/...`; self-check fixtures at :994-998, :1132, :1224 [VERIFIED: Read backup-state.ts:192-203] |
| `test/integration/fixtures/tempRepo.ts:48-50` | `ignition/deployments/chain-1/...` → `contracts/ignition/...` |
| `test/integration/honeypotDeploy.eth.test.ts:35` | `../../ignition/deployments/chain-1/deployed_addresses.json` → `../../contracts/ignition/...` |
| `.gitignore:40` | `!ignition/deployments/*/artifacts/` → `!contracts/ignition/deployments/*/artifacts/`. Without it, the root `artifacts/` rule matches the moved Ignition artifacts [VERIFIED: Read .gitignore:36-41] |
| `.gitattributes` | `-text` rule follows to `contracts/ignition/deployments/**` |
| `tsconfig.json:13,15` | `"types": ["node", "hardhat", "chai"]` → `["node"]`; drop `"hardhat.config.ts"` from `include` (otherwise `tsc --noEmit -p tsconfig.json` fails once Hardhat leaves the root) [VERIFIED: Read tsconfig.json] |
| `eslint.config.mjs` | ignores `artifacts/`, `cache/`, `typechain-types/`; also ignore `contracts/` (own package) |
| `test/unit/ethersV6ToolboxConfig.test.ts` | asserts root `hardhat.config.ts` imports toolbox **and** "ethers is installed at version 6.16.0". Repoint it to `contracts/hardhat.config.ts`, and update the ethers check in the ethers bump commit |
| `test/unit/rails/forkShellOnly.test.ts:278`, `test/unit/rails/hardhatChildEnv.test.ts` | check hardhat specifiers / child env |
| `test/realpath/triage/AUD-SCRIPTS-001.test.ts` | tests the D-07 scripts → delete or rework with the deletion |
| `test/realpath/triage/AUD-TESTI-038.test.ts`, `test/integration/anti-rug/multiSignalEnd2End.test.ts`, `test/unit/forkKit.test.ts`, `test/unit/forkCapture.test.ts` | mention hardhat/artifacts; review |
| `.github/workflows/test.yml` | `hardhat-compile`: `npm ci` with `working-directory: contracts`, then `npx hardhat compile`; slither/mythril: target `contracts/contracts/honeypot/HoneypotChecker.sol`, remap `@openzeppelin/=contracts/node_modules/@openzeppelin/`; mythril's severity gate `npx ts-node scripts/check-mythril-report.ts` stays at the root (needs the root install). `setup-node` `cache-dependency-path: contracts/package-lock.json` for contracts jobs |
| `docs/operations/going-live.md:412,611` | `npx ts-node scripts/deploy-honeypot-checker.ts` → the package path |
| `contracts/scripts/deploy-honeypot-checker.ts` | spawns `npx hardhat ignition deploy ignition/modules/HoneypotChecker.ts` (relative to cwd); it must run with `cwd` = `contracts/`. It imports `../src/utils/logger`, which becomes `../../src/utils/logger` and crosses the package boundary (Open Question 3) |
| root `package.json` | remove `@openzeppelin/contracts`, every `@nomicfoundation/*`, `hardhat`, `@typechain/*`, `typechain`, `chai`, `@types/chai`, `@types/mocha`, `hardhat-gas-reporter`, `solidity-coverage` |
| census | `scripts/signing-census-exceptions.json` "floor": 24 [VERIFIED: Read :3]. D-07 deletes 10 unlocked sites (addLiquidity 5, deploySepoliaTest 5) and the `excluded` row `addLiquidity.ts | main | contract.getPair`. All their rows cite `AUD-SCRIPTS-002`. With 28 sites today, the floor must drop to 18 in a commit whose message names the finding (`--check-floor-history` rule) |

**Gitignored root output to delete (AC-36):** `artifacts/` (holds stale `UniswapV2*` artifacts), `cache/`, `typechain-types/`, plus root `coverage/` and `dist/` if desired (both ignored).

**AC-35 proof (simplest sound mechanism):**
1. Before the move, at the root: `npx hardhat compile --force` with the R10 minimal env, so no `.env` reaches the Hardhat process (AC-59). Then a one-line Node script writes `{sourceName, contractName, bytecode, deployedBytecode, sha256 of each}` for every `artifacts/**/*.json` that is not `.dbg.json`, to a JSON file **outside the repo** (backups folder or scratchpad).
2. After the move: `npm ci` and `npx hardhat compile --force` in `contracts/`, the same script over `contracts/artifacts/`, then a byte comparison of the two JSON files. The metadata hash is the CBOR tail of `bytecode`/`deployedBytecode`, so comparing those fields covers it.
3. Don't compare against `ignition/deployments/*/artifacts/*.json`. That is the deployment-time build, and the checker source changed after it (STATE: "redeploy ETH with the 18-REVIEW-FIX Solidity hardening").
4. AC-34: `sha256` of each moved Ignition file vs the SAFE-01 manifest (`MANIFEST.json` in the latest `C:/Users/jackc/crypto-snipe-bot-backups/<date>` folder); offline read of `deployed_addresses.json` for `chain-1` and `chain-11155111`.

## Fork harness state (R10), measured today

| Finding | Original evidence (@23a6461) | State at HEAD | Remaining work |
|---|---|---|---|
| AUD-TESTI-017 | setup.ts falls back to `ALCHEMY_URL`; Hardhat child inherits env; config `dotenv.config()` | Fixed parts: `resolveForkRpcUrl` (`test/fork/helpers/forkRpcUrl.ts`) requires `ETH_FORK_RPC_URL` from the shell only, and `buildHardhatChildEnv` builds the env from `test/.env.test` sentinels, OS essentials, the two shell keys and the fork rails preload. Still open: `hardhat.config.ts:9` unconditional `dotenv.config()`; `:98-99` `ETH_FORK_RPC_URL || ALCHEMY_URL` fallback [VERIFIED: Read hardhat.config.ts]. Also, the child env **does** contain `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY` and `ALCHEMY_URL` as sentinel values today: `test/unit/rails/hardhatChildEnv.test.ts:31-32,63` asserts `env.DEPLOY_PRIVATE_KEY === sentinels.DEPLOY_PRIVATE_KEY` | AC-27 requires those three keys to be **absent**: drop them in `buildHardhatChildEnv` and flip that test. Remove the `ALCHEMY_URL` fallback. Skip dotenv in the config under the harness. Mechanism options: (a) the rails preload sets a `Symbol.for` marker the config checks; (b) a marker env var set by `buildHardhatChildEnv` (the helper's header says "Nothing here adds … a new env var (D-ROLLBACK)", so (a) fits better) |
| AUD-TESTI-021 | guards `console.warn` + `return` | Still present: `console.warn` early returns in antiRugDetector (1), captureRehearsal (4), deliberateBuyReplay (3), exitStatePersistence (5), honeypotChecker (6), honeypotMultiAmount (3), realLaunchReplay (4) | Missing `ETH_FORK_RPC_URL`/artifact → throw (fail). Other skips → `ctx.skip(condition, 'reason')` (Vitest 4.1 `context.skip(condition, message)`; the note lands in the result as `note`) [CITED: vitest v4.1.12 docs api/test.md, advanced/test-case.md]. "Zero executed tests fails": Vitest has no built-in option (`passWithNoTests` covers zero *files*, not all-skipped). Use a JSON report + check step in `test:fork` (the repo's established pattern, cf. `check-knownbug-flips`), or a custom reporter counting non-skipped results in `onTestRunEnd` [CITED: vitest advanced/reporters.md]. Whether a reporter can force a non-zero exit is unverified (A6) |
| AUD-TESTI-024 | inline copies of the chainId predicate; snipeLifecycle none; tripped gate returns | Inline copies remain in `antiRugDetector.fork.test.ts`, `honeypotChecker.fork.test.ts`, `honeypotMultiAmount.fork.test.ts`; `snipeLifecycle.test.ts` and `honeypotDeploy.eth.fork.test.ts` have no gate; `phase24/*` use `forkKit` → `requireRealMainnetGate` | Use the shared `test/fork/helpers/realMainnetGate.ts` everywhere; a tripped gate throws. AC-29's "non-harness node on 127.0.0.1:8545 fails the run": globalSetup already checks the node it spawned, so the per-file gate must also detect a node that is not the harness's (e.g. an `EADDRINUSE` from the spawn already rejects; a stray node answering chainId ≠ 31337 must fail) |

AUD-TESTI-019/-022/-023 → set `owner_phase` 28 (AC-31). The R10 commits land before the R11 relocation commit (AC-30, AC-53).

## Dependency matrix and audit resolution (R14, R15)

`npm audit --omit=dev` today: **11** (critical 1, high 5, moderate 5) [VERIFIED: ran read-only today].

| Advisory package | Severity | Path today | Resolved by |
|---|---|---|---|
| proxy-addr ≤2.0.7 | critical | express → proxy-addr | express 5.3.0 bump + lock refresh (proxy-addr 2.0.8) |
| axios <1.20 (many) | high | direct | axios 1.22.0 (OD-3) |
| body-parser 2.0-2.3.0 | high | express | lock refresh (2.4.0) |
| form-data 4.0.0-4.0.5 | high | axios | lock refresh (4.0.7; axios 1.22 needs ^4.0.6) |
| ip-address ≤10.7.3 | high | telegram → socks → ip-address | lock refresh (socks 2.8.11, ip-address 10.7.7) |
| ws 8.0-8.22.2 | high | direct **and** `ethers/node_modules/ws` | root ws 8.23.1 **plus** `overrides: { "ws": "$ws" }` (ethers 6.17.0 pins 8.21.0) |
| ethers ≤6.16.0 | moderate | direct (via its ws) | ethers 6.17.0 + the ws override |
| follow-redirects ≤1.15.11 | moderate | axios | lock refresh (1.16.3) |
| qs ≤6.16.0 | moderate | express/body-parser | lock refresh (6.17.1) |
| socks 2.7.2-2.8.6 | moderate | telegram | lock refresh |
| uuid 13.0.0 | moderate | direct | removed (`crypto.randomUUID()`) |

**Final overrides block (proven):**
```json
"overrides": {
  "@flashbots/ethers-provider-bundle": { "ethers": "$ethers" },
  "ws": "$ws"
}
```
Scratch proof with the full target root manifest (12 runtime deps at latest, the target dev deps including the four new tools, no Hardhat), npm 11.21.3, `--legacy-peer-deps=false`: `npm install` then `npm ci` succeed; `npm ls --all` exit 0; `npm ls ethers` = one `ethers@6.17.0` ("deduped" under flashbots, no `invalid`); `npm audit --omit=dev` and plain `npm audit` both report **0**; `uuid` absent from the tree [VERIFIED]. Each override goes in a commit whose message gives its reason (AC-44): flashbots → AUD-ROOT-001 / OD-2 interim; ws → ethers 6.17.0 pins ws 8.21.0 (GHSA pong-DoS <8.23.0).

**Majors:** only better-sqlite3 (12→13) and dotenv (17→18). Everything else is minor/patch and may share a commit (SPEC edge table: "minor and patch bumps may share a commit").

**Clean install order:** `.npmrc legacy-peer-deps=true` hides peer conflicts for **every** package, including the Hardhat family at the root (toolbox peers float). Remove the line **after** R11 has taken Hardhat out of the root and the flashbots override is in place, and regenerate the lock in that commit (a lock written under `legacy-peer-deps=true` omits auto-installed peers). CI: drop `--legacy-peer-deps` from all four `npm ci` lines.

**DEPS-03 "allowScripts" note:** ROADMAP/REQUIREMENTS mention "better-sqlite3 `allowScripts`". better-sqlite3 13.2.0 has no install script at all, so nothing needs allowing [VERIFIED: npm registry]. Record this in the plan so no one adds config for it.

## better-sqlite3 13 (R16) facts and DEPS-06 procedure
- 13.0.0 moved to node-addon-api (N-API), so one binary works on any Node ≥22 [CITED: release notes]. That is why the bump must come before Node 26: the installed 12.8.0 binary is ABI 127 only. No API removals are listed for 13.0.0. It adds `db.explain()` and `statement.toString()`. 13.0.1 fixed cross-realm plain-object binding; 13.0.2 fixed worker-termination aborts; 13.2.0 throws on `unsafeMode()` of a closed DB and loads local builds before prebuilds [CITED: github.com/WiseLibs/better-sqlite3/releases]. `@types/better-sqlite3` 7.6.13 stays (dev dep; no removed API).
- Schema: `CURRENT_SCHEMA_VERSION = 18` [VERIFIED: Read src/utils/dbSchema.ts:14]; the live DB was upgraded 7→18 on 2026-12-08 (STATE). Kill switch: table `pause_state` (single row `id = 1`: `paused`, `paused_at`, `paused_by`, `reason`), plus `chain_stop` (schema 18, persisted chain Stop).
- **Procedure:**
  1. With the bot off, the operator runs a one-liner on Node 22 by absolute path: `C:/Users/jackc/AppData/Local/nvm/v22.16.0/node.exe node_modules/ts-node/dist/bin.js scripts/backup-state.ts --source . --dest C:/Users/jackc/crypto-snipe-bot-backups`. `npm run backup:state` would pick the global Node 24 and refuse at the ABI check, as `db:upgrade` did on 2026-12-08.
  2. The operator also runs the AC-49 one-liner (sha256 + mtime of `data/bot.db`, `-wal`, `-shm`) before and after the check.
  3. The agent copies the backup's `data/` files to a scratch folder and opens them `{ readonly: true, fileMustExist: true }` under 12.8.0 (before the bump): `PRAGMA user_version`, `PRAGMA journal_mode`, `SELECT * FROM pause_state`, `SELECT * FROM chain_stop`.
  4. Bump to 13.2.0.
  5. The agent reads a fresh scratch copy under 13.2.0 and compares.
  - backup-state copies raw bytes (`data/bot.db` + `-wal` + `-shm`) without opening the DB, which with the bot off satisfies AC-48's "with its -wal/-shm files while nothing was writing".

## Node 26 facts (R12, R13)
- Current Node 26 LTS ("Lithium"): **26.14.0**, released 2026-11-30, bundled npm **11.21.3**, `process.versions.modules` **147**. 26.13.1 (2026-11-10) was a security release; 26.13.0 (2026-10-28) was the first LTS [VERIFIED: https://nodejs.org/dist/index.json fetched today]. Installed locally: v18.20.8, v20.19.4, v22.16.0, v24.18.0, v24.21.0. No v26 [VERIFIED: ls of the nvm folder].
- `.nvmrc`: `26.14.0`. `engines.node`: `">=26.14.0"` (a floor; AC-38). `packageManager`: `"npm@11.21.3"`. Node 25+ no longer ships Corepack, so `packageManager` is metadata, and npm itself does not enforce it [CITED: nodejs.org/en/blog/release/v25.0.0 "build: stop distributing Corepack"; nodejs.org docs corepack].
- CI: `actions/setup-node@v4` with `node-version-file: '.nvmrc'` (replaces `node-version: '22'` in 4 jobs) [ASSUMED: setup-node input name from training; standard, low risk].
- **22 ABI-127 guards to replace (AC-41):** `scripts/backup-state.ts:82`, `capture-baselines.ts:39`, `check-commit-taxonomy.ts:83`, `check-knownbug-flips.ts:69`, `check-real-db-migration.ts:74`, `check-realpath-mocks.ts:85`, `check-recordings-compared.ts:70`, `check-signing-census.ts:158`, `check-vi-mock-paths.ts:45`, `db-init.ts:43`, `db-upgrade.ts:108`, `forensic-db.ts:76`, `fork-capture.ts:53`, `fork-results-extract.ts:40`, `nac01-exact-value-check.ts:68`, `red-proof-bot-wiring.ts:37`, `red-proof-conversions.ts:59`, `revert-proof.ts:95`, `triage-report.ts:50`, `update-recordings.ts:35`, `verify-prod-untouched.ts:69`, plus usage text in backup-state (:1294) and the `.github/workflows/test.yml:12` comment. The guards include the gate tools themselves (`check:commits`, `check:census`, `check:recordings-compared`, `check:vi-mock`, `check:realpath-mocks`), so after the switch the wave gate cannot run until they accept 26. Recommended: one shared helper (e.g. `assertNodeFloor(tool)`, refusing when `Number(process.versions.node.split('.')[0]) < 26`), a test pinning its floor equal to `.nvmrc`'s major and `engines`, and all 22 call sites switched in the Node 26 commit. `db-upgrade` gets its own "accepts 26, refuses older" test (AC-41). Test-file mentions of "Node 22.16.0" are timing comments only and are out of AC-41's scope.
- Running Node 26 without switching machine-wide: per command, `PATH="/c/Users/jackc/AppData/Local/nvm/v26.14.0:$PATH" npm …` (Bash) or `C:/Users/jackc/AppData/Local/nvm/v26.14.0/node.exe …`. `npm run` takes `node` from PATH, which is exactly how `db:upgrade` hit Node 24 on 2026-12-08.
- Native modules after the switch: better-sqlite3 13 is N-API. The other native packages in the tree (esbuild/rollup platform binaries, websocket's optional bufferutil) are not tied to the Node ABI, so no reinstall is needed [ASSUMED].

## Repo junk facts (R7)
- Tracked: `.DS_Store`, `.idea/.gitignore`, `.idea/crypto-snipe-bot.iml`, `.idea/modules.xml`, `.idea/vcs.xml`. Both patterns are already in `.gitignore`, so `git rm --cached` suffices [VERIFIED].
- `.claude/worktrees/` does not exist; `git worktree list` shows only the main checkout [VERIFIED]. AC-22's check is a no-op today; record it.
- **Conflict:** `scripts/backup-state.ts:196,201` `BOT_STATE_BAK = '.bot-state.json.bak'`, `FIXED_REQUIRED = [DB_FILE, CHAIN1_JOURNAL, BOT_STATE_BAK]` [VERIFIED: Read]. Once R7 removes the file, backup-state (and so `db-upgrade`, which spawns it, and D-08's copy) refuses with "missing required file". The same commit must drop it from `FIXED_REQUIRED` and the inventory, and update the self-check fixtures. Nothing in `src/` reads `.bot-state.json.bak`; only `.bot-state.json` (legacy import, `dbPath.ts:490-492`, `dbSchema.ts:728`) [VERIFIED: grep]. So the removal is behaviour-neutral for the bot.
- If D-08's backup runs **before** R7, it captures `.bot-state.json.bak` too. Either order works once backup-state is fixed in the R7 commit.

## `.env.example` sync (R8) facts
- `ETH_FORK_RPC_URL` is **already** in `.env.example` (line 352); `NODE_ENV` is missing (read at `src/api/middleware/auth.ts`) [VERIFIED: grep].
- Listed but not read by `src/`/`scripts/`/hardhat config: `BSCSCAN_API_KEY`, `BASESCAN_API_KEY`, `ARBISCAN_API_KEY` (marked deprecated in the file), `TEST_WALLET_PRIVATE_KEY` (only named in `nac01-exact-value-check.ts`), `ALLOW_REAL_MAINNET` (test-only fork key → belongs in `test/.env.test`), `MEV_SELL_COINBASE_BRIBE_ENABLED`/`MEV_BUY_COINBASE_BRIBE_ENABLED` (registered in `src/config.ts:191,228` `REQUIRED_ENV_VARS` with `required: false`, "read NOWHERE"). `RPC_TIMEOUT_MS`, listed as unread in AUD-ROOT-004, is now read (`notifier.ts` via `readEnvNumber`, plan 24-17). `*_HONEYPOT_CHECKER_ADDRESS` is read through a template (`chainRegistry.ts:769`) [VERIFIED: grep].
- Constraints: `test/unit/rails/envExampleSync.test.ts` keeps `test/.env.test` in lock-step with `.env.example`. The rails scrub list starts from `.env.example`'s keys (`test/rails/core.cjs` `loadEnvFiles`/`applyEnv`). `test/unit/envExampleSpecs.test.ts` enforces default + description for numeric keys. The new sync test can reuse `test/helpers/sourceGraph.ts` (AST walk; `test/unit/envNumberScan.test.ts` already classifies literal and template keys).
- The env-matrix recordings key off variables read by config/registry/risk, not `.env.example`, so `.env.example` edits change no recording [VERIFIED: envMatrix.test.ts header].
- **Blocker for executors:** the secret-read guard currently refuses any Bash command that reads `test/.env.test` (observed this session). The local hook exemption was erased, as STATE predicted. R8 and R10 edit `test/.env.test`. Plan the exemption re-apply (memory: "re-apply by verified three-way merge") before those tasks.

## Runtime State Inventory

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | Prod DB `data/bot.db` (schema 18): never touched; read only as a backup copy (D-08). Ignition journals under `ignition/deployments/chain-*/journal.jsonl`: path changes, bytes must not. SAFE-01 backup manifests in `C:/Users/jackc/crypto-snipe-bot-backups/*/MANIFEST.json` record `ignition/deployments/...` relative paths | Code edit: backup-state's `IGNITION_ROOT`. Data: none; the move is hash-verified against the manifest (AC-34). Old backups keep old relative paths: `--verify` of an old archive must still work. Check whether `backup-state --verify` derives expected paths from the manifest itself |
| Live service config | None. No external service references these paths (Ignition `--network` runs are out of scope, P4) | None. Verified by grep of `src/`: no reference to `ignition/` or `artifacts/` |
| OS-registered state | None. No scheduled tasks or services run the bot (bot OFF for v7.0). nvm-windows default stays on Node 24 (D-10 "never nvm use") | Operator installs `v26.14.0` alongside; the default `node -v` must stay unchanged |
| Secrets/env vars | `.env` stays at the repo root; the contracts config must read `../.env` explicitly. `test/.env.test` keys change (R8/R10). The secret guard blocks reading it until the exemption is restored | Code edit (dotenv path in `contracts/hardhat.config.ts`); restore the guard exemption before editing `test/.env.test` |
| Build artifacts / installed packages | Root `artifacts/` (stale `UniswapV2*`), `cache/`, `typechain-types/`, `coverage/`, `dist/` (all gitignored); root `node_modules` holds Hardhat today; `dashboard/src/**/*.js` stale build copies (ignored) | Delete the root Hardhat outputs in R11 (AC-36). The root `npm ci` after the prune removes the Hardhat packages. Leave the dashboard `.js` files alone (Phase 29; ignored by Prettier) |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Cycle detection incl. type-only + dynamic imports | a custom import-graph script | dependency-cruiser `no-circular` + `tsPreCompilationDeps: true` | D-09; it already catches the `await import('./bot')` edge |
| Unused files/exports/deps | grep audits | knip with vitest plugin | Understands test entries, setupFiles, peer deps |
| Tailwind class order | manual sorting | prettier-plugin-tailwindcss with `tailwindStylesheet` | v4 needs the design system loaded |
| Peer-pin workaround | `--legacy-peer-deps`, `--force` | npm `overrides` with `$ethers` / `$ws` | AC-61 forbids suppression; overrides keep one ethers |
| Byte-exact Ignition files | ad-hoc CRLF handling | `.gitattributes` `-text` | Git writes blob bytes verbatim |
| Session token | uuid package | `crypto.randomUUID()` | Built in; same v4 format |
| "Second load is a no-op" | re-reading flags per module | one loader with a `Symbol.for` guard | Survives duplicate module instances (SUMMARY pitfall 2) |

## Common Pitfalls

### Pitfall 1: The `fmt:` commit breaks exact-text source pins
**What goes wrong:** Tests and tools that compare source text break after formatting. 27 test files read `src/`/`scripts/` text (e.g. `test/unit/mainEntry.test.ts` "(4) the boot entry imports nothing stateful", `sourceTextGate.test.ts`), and `scripts/red-proof-conversions.ts` holds 62 exact `find:` strings (e.g. `"import * as dotenv from 'dotenv';"`).
**How to avoid:** Run the suite once on the formatted tree (part of the normal gate). Fix only the text pins that break, inside the `fmt:` commit, and list them in its body. The red-proof tools are historical (no test runs them). Note their stale strings for Phase 29's HYG-03; don't fix them here.
**Warning signs:** failures whose message quotes source text.

### Pitfall 2: Prettier --check fails on CRLF working copies
**What goes wrong:** 427 working files are CRLF, so `endOfLine: lf` reports them.
**How to avoid:** `git checkout-index --force --all` after the `.gitattributes` commit, then verify the w/crlf count is 0.

### Pitfall 3: Formatting files that R11 later moves
If `fmt:` precedes R11, `.prettierignore` must exclude `hardhat.config.ts`, `ignition/` and `scripts/deploy-honeypot-checker.ts`, or the relocation commit is no longer a pure rename.

### Pitfall 4: R5 changes the env-matrix golden master
**What goes wrong:** `test/realpath/recordings/env/VITEST.json` records `dotenvLoaded` per VITEST case from a child that imports **only** `src/config` (`test/realpath/env/fixtures/vitestFlagChild.ts`). `envMatrix.test.ts` builds its variable list from the config/registry/risk modules' reads and asserts `expect(b.list).toContain('VITEST')` (line 600). `_baseline.json` lists `VITEST`. Removing `if (!process.env.VITEST) dotenv.config()` from `config.ts` flips the unset/empty cases to `false` and drops `VITEST` from the list, so recordings change in a non-`behavior:` commit and `check:commits` fails.
**How to avoid:** In the same R5 commit, update the harness, not the recordings. The child imports the env loader, then config, exactly as entry points do. The matrix discovers the loader by its exported symbol (sourceGraph finds modules by symbol, never by file name) and counts its `VITEST` read under the config label. The loader keeps the exact `!process.env.VITEST` truthiness. The full realpath run then compares bytes unchanged.
**Warning signs:** any diff under `test/realpath/recordings/env/`.

### Pitfall 5: Other R5 test fallout
`test/unit/rails/dotenvSrcSkip.test.ts` (five gated sites, child probes `test/rails/probes/dotenvProbe.ts config|notifier`), `notifierProdPathProbe.ts`, `test/realpath/triage/AUD-DB-005.test.ts` + `fixtures/logLevelOrder.ts` (pins "LOG_LEVEL from .env is ignored"; it imports `src/config` expecting it to load `.env`, so it must import the loader first; it must still observe `info`, D-03), `mainEntry.test.ts` (main imports nothing stateful: the env loader import must satisfy it), `test/unit/configEnvVar.test.ts`, `sourceTextGate.test.ts`.

### Pitfall 6: Deleting code leaves `vi.mock` of deleted modules
`vi.mock('../../../src/utils/gasManager', …)` in `test/integration/anti-rug/botWiring.test.ts:419` and `test/unit/bot/exitFailedHeldResume.test.ts:199`; `ethersV6BigIntArithmetic.test.ts:111,143,174` import gasManager. `check:vi-mock` fails on an unresolvable specifier (AC-11). Remove them in the deletion commit. Also, deleting a dead function can remove a value import, which changes module evaluation order. TS already elides imports used only in type positions or not at all (e.g. bot.ts's legacy `tokenSafety` names and `getGasOptions` are already elided), but an import used only inside a deleted function is not. Check that no module with import-time side effects (config, db, notifier, logger, risk) moves in the bot's evaluation order. The realpath ordering tests catch it at the gate.

### Pitfall 7: Contracts `npm ci` fails with floating peers
**What goes wrong:** Pinning hardhat 2.26.0 alone fails, because peers resolve to `hardhat-ethers@3.1.4`, which needs hardhat ^2.28.
**How to avoid:** Pin every toolbox peer exactly (the manifest above, proven).

### Pitfall 8: The contracts config loses the root `.env`
`dotenv.config()` resolves from cwd. From `contracts/` it finds nothing, and a deploy would fail on a missing `DEPLOY_PRIVATE_KEY`, or worse, a later default could be wrong. Use an explicit `../.env` path (and skip under the harness).

### Pitfall 9: The `.gitignore` negation does not follow the move
`artifacts/` (unanchored) matches `contracts/ignition/deployments/chain-1/artifacts/`. Already-tracked files stay tracked, but update the negation so future Ignition artifacts are not ignored.

### Pitfall 10: The gate tools refuse Node 26
`check:commits`, `check:census`, `check:recordings-compared`, `check:vi-mock` and `check:realpath-mocks` all refuse any ABI but 127. The Node 26 commit must switch them in the same commit, or its own wave gate cannot run.

### Pitfall 11: Unverified Node 26 behaviour of ts-node 10.9.2, the rails and Vitest 4
ts-node registers CommonJS `require.extensions`. Node ≥23.6 strips types natively, and any `--import` in `NODE_OPTIONS` routes the entry through the ESM loader, where Node's stripping runs instead of ts-node (no type check; `enum`/parameter properties unsupported). The rails use `--require`, not `--import` [CITED: pnpm PR #16448 analysis, verified across Node 18-26]. ts-node demonstrably ran on Node 24 here (the operator's `npm run db:upgrade` reached `assertRuntime` on 24). Node 26 itself is unproven, so the first Node 26 step should run one script and one test file before the full gate.

### Pitfall 12: axios 1.10 → 1.22 behaviour notes
1.15.0 rejects CR/LF in headers. 1.15.1 enforces `maxContentLength` on streams. 1.18.0 strips caller-specified sensitive headers on cross-origin redirects. 1.18.1 defers env-proxy handling to Node. 1.21.0 (BREAKING) means custom class instances as header defaults must become plain maps. 1.22.0 removes `proxy-from-env` and makes a negative timeout a timeout error [CITED: axios CHANGELOG]. The bot's calls are plain JSON GET/POST with a timeout. Realpath mocks axios for relays, so recordings won't see transport changes (D-EVIDENCE-BAR: not live-proven until Phase 32).

### Pitfall 13: CI on Node 26 and the Linux `npm ci` are only observable at push
Memory "single push on ship": CI runs when the branch is pushed at ship time. AC-40/AC-47's Linux/CI halves are verified on the PR, not mid-phase. Say so in the plan.

### Pitfall 14: dotenv 18 reads `DOTENV_*` from the environment
Without explicit options, `DOTENV_PATH`/`DOTENV_OVERRIDE` in a shell would redirect or override. Pass explicit `path` and `override:false`. The rails already scrub `DOTENV_*` in tests (`DOTENV_PREFIX_RE` in `core.cjs`).

## Code Examples

### Root manifest target (fragment)
```json
{
  "name": "crypto-snipe-bot",
  "version": "1.0.0",
  "private": true,
  "type": "commonjs",
  "engines": { "node": ">=26.14.0" },
  "packageManager": "npm@11.21.3",
  "overrides": {
    "@flashbots/ethers-provider-bundle": { "ethers": "$ethers" },
    "ws": "$ws"
  }
}
```
(no `main`; `name`/`version` are already correct, and the planner confirms `version`)

### R9 staged-blob check (core lines)
```bash
cd "$(git rev-parse --show-toplevel)" || exit 1
while IFS= read -r -d '' f; do
  [[ "$f" =~ $ALLOW_REGEX ]] && continue
  size=$(git cat-file -s ":$f") || continue
  [ "$size" = "0" ] && empties+=("$f")
done < <(git diff --cached --name-only -z --diff-filter=AM)
```
Test (AC-26): tests may spawn only Node/npx through `spawnRailedChild`, so use a railed Node child that builds a throwaway repo under `os.tmpdir()`, stages an empty blob with a non-empty working copy, and runs `bash <repo>/scripts/check-empty-files.sh` from the root and from a subfolder (the pattern of the commit-taxonomy self-test).

### CI fragment
```yaml
- uses: actions/setup-node@v4
  with:
    node-version-file: '.nvmrc'
    cache: 'npm'
- run: npm ci
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| better-sqlite3 per-ABI prebuild-install | N-API binary shipped in the package, no install script | 13.0.0 (2026-07) | Bump before Node 26; no `npm rebuild`; no `allowScripts` |
| dotenv tips on stdout; `config()` ignores env options | Injection line on stderr; `config()` honors `DOTENV_*` unless explicit; `quiet` option | 18.0.0 (2026-09) | `quiet: true` + explicit options |
| Corepack bundled | Not distributed | Node 25.0.0 | `packageManager` is metadata only |
| `telegram` (gramjs) | archived; fork `teleproto` | 2026 | Out of scope; note for a future phase |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `git checkout-index --force --all` rewrites all tracked working files with the new `eol=lf`, and gitattributes `eol` overrides `core.autocrlf` | Line endings | `prettier --check` still sees CRLF locally; fall back to deleting and re-checking-out tracked files |
| A2 | `actions/setup-node@v4` input is `node-version-file` | Node 26 | CI step fails at push; trivial fix |
| A3 | ts-node 10.9.2, the rails (`fs`/`net` monkeypatching) and Vitest 4.1 run unchanged on Node 26.14.0 | Pitfall 11 | Node 26 switch blocked; would need the Phase 26 runner change early (re-surface to operator) |
| A4 | Hardhat 2.26.0 (`hardhat node --fork`, compile) works on Node 26 | Contracts | The fork harness breaks after the Node switch; contracts CI jobs fail |
| A5 | Native packages other than better-sqlite3 do not depend on the Node ABI | Node 26 | A module fails to load on 26; reinstall needed |
| A6 | A Vitest reporter cannot reliably force a non-zero exit, so a JSON-report check is safer for "zero executed tests fails" | Fork harness | If reporters can set the exit code, a reporter is simpler |
| A7 | The operator does not rely on `pino-pretty` locally (knip: unused; README claims it is "enabled in dev" but no code enables it) | knip | Removing it loses a local pipe tool; `npx pino-pretty` still works |
| A8 | `backup-state --verify` of pre-move archives needs no change after `IGNITION_ROOT` moves | Runtime State | Old backups fail to verify; would need a manifest-driven path |

## Open Questions

1. **AC-13 scope: "each runnable `scripts/*.ts` loads env as its first import."**
   - What we know: 10 scripts load `.env` today (after D-07). About 20 others (`verify-prod-untouched`, `forensic-db`, `fork-capture`, `nac01-exact-value-check`, `backup-state`, the `check-*`/proof tools) deliberately never read `.env` and say so in their headers. Making them load it would be a behaviour and safety change.
   - Recommendation: read AC-13 as "every entry point that loads env does it as its first import, through the one loader". State that interpretation in the plan and pin it with a test that lists the env-free scripts. This is an interpretation of locked wording, so surface it to the operator at plan review rather than deciding it silently.
2. **Prettier `printWidth`** (operator-visible churn: 120 → ~72k/32k lines; 160 → ~41k/25k lines). This is Claude's discretion per CONTEXT; recommend 160.
3. **`contracts/scripts/deploy-honeypot-checker.ts` imports the root logger** (`../src/utils/logger`). Keeping the relative import works only with the root installed. Replacing it with console output changes the deploy script's log format (not a money path, but a visible change).
   - Recommendation: keep the import (pure relocation) and note it for Phase 30, where Hardhat 3 reworks the package.
4. **Dev tool versions vs the legitimacy age signal:** pin the slightly older releases (prettier 3.10.1, dependency-cruiser 18.9.0) to clear `too-new`, or take the latest with the one combined checkpoint. knip has no release older than 7 days in 6.5x.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node 22.16.0 (absolute path) | everything until the Node 26 switch | ✓ | v22.16.0 | — |
| Node 26.14.0 | R13 | ✗ | — | Operator runs `nvm install 26.14.0` (D-10), one line, never `nvm use` |
| npm | installs | ✓ | 11.17.0 (global; the target is 11.21.3, bundled with Node 26) | `npx npm@11.21.3` to reproduce CI resolution (used in this research) |
| git (Git for Windows, bash) | R1, R9 test | ✓ | — | — |
| `core.autocrlf` | R1 | `true` (global) | — | `.gitattributes eol=lf` overrides |
| dashboard `node_modules` (tailwindcss 4.2.2) | Prettier Tailwind plugin | ✓ | 4.2.2 | `npm ci --prefix dashboard` |
| solc 0.8.28 compiler cache | AC-35 compile | probably ✓ (previous compiles) | — | Hardhat downloads it (network) |
| `ETH_FORK_RPC_URL` (archive RPC, shell only) | AC-37 fork run | operator only | — | Operator-run step |
| Docker / slither / mythril | CI contracts jobs | CI only | pinned in workflow | — |

**Missing dependencies with no fallback:** none. Node 26 is an operator install step.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 4.1.x (projects: unit, integration, realpath, fork), Node 22.16.0 → 26.14.0 |
| Config file | `vitest.config.ts` (SAFE-02 rails via `test/rails/setup.cjs`, ledger `globalSetup`) |
| Quick run command | `PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" npx vitest run <file> --project <p>` |
| Full suite command | `npm test` (unit + integration + realpath) then `npm run check:recordings-compared`, `npm run check:commits`, `npm run check:census`, `npm run check:vi-mock` (the wave gate). New at the gates: `npm run knip`, `npm run check:cycles`, `npm run format:check` |

### Phase Requirements → Test Map
| Req / AC | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| R1 AC-01..04 | gitattributes rules; renormalize no-op; Ignition hashes | static + one-off | `git diff --ignore-cr-at-eol <c>~1 <c>`; sha256 vs manifest; `git add --renormalize . && git status --porcelain` | one-off commands |
| R2 AC-05..08 | one fmt commit; check passes | static | `npm run format:check` | ❌ Wave 0 (scripts + config) |
| R3 AC-09..11 | dead code gone; knip 0 | static | `npm run knip`; `npm run check:vi-mock` | ❌ knip config; ✅ vi-mock gate |
| R4 AC-12 | 0 cycles | static | `npm run check:cycles` | ❌ Wave 0 config |
| R5 AC-13 | loader first import; no other dotenv site | unit (source scan) | new test over `src/`+`scripts/` via `test/helpers/sourceGraph.ts` | ❌ |
| R5 AC-14 | second load no-op | unit | new loader test | ❌ |
| R5 AC-15/66 | real `.env` never loaded under tests | rails | `test/unit/rails/dotenvSrcSkip.test.ts` (updated), `test/rails/probes/dotenvProbe.ts` | ✅ (update) |
| R5 D-03 | LOG_LEVEL stays ignored where ignored | realpath | `test/realpath/triage/AUD-DB-005.test.ts` (fixture updated) | ✅ (update) |
| R5 recordings | env matrix unchanged | realpath | `test/realpath/env/envMatrix.test.ts` + `check:recordings-compared` | ✅ (harness update) |
| R6 AC-16..19 | alert text follows verdict | unit | new builder test (V2 + V3, safe/unsafe/unknown); `AUD-BUY-009.test.ts` flips (knownBug) | ❌ new; ✅ triage |
| R7 AC-20..23 | junk untracked; hashes unchanged | one-off | `git ls-files`; sha256 before/after (operator for `data/`) | — |
| R8 AC-24/25 | `.env.example` ↔ reads, both directions | unit | new sync test (extends envExampleSpecs/envNumberScan patterns) | ❌ |
| R9 AC-26 | staged blob checked, from any cwd | unit (railed child) | new test + fixture child | ❌ |
| R10 AC-27..31 | minimal child env; fail-closed; tripwire | unit + fork | `test/unit/rails/hardhatChildEnv.test.ts` (flip), `realMainnetGate.fork.test.ts`, `npm run test:fork` (operator, needs `ETH_FORK_RPC_URL`) | ✅ (update) |
| R11 AC-32..37 | package installs; no root hardhat; hashes; bytecode | one-off + fork | `npm ci` in `contracts/`; `npm ls hardhat`; bytecode JSON diff; `npm run test:fork` | — |
| R12 AC-38/39 | manifest fields | unit | small manifest test (`engines` floor = `.nvmrc` major; `packageManager` major) | ❌ |
| R13 AC-40..42 | Node 26 everywhere; db-upgrade floor | unit | new `assertNodeFloor` test + db-upgrade accepts-26/refuses-older test | ❌ |
| R14 AC-43..46 | audit 0; latest; one ethers | static | `npm audit --omit=dev`; `npm ls ethers`; `npm outdated --omit=dev` | — |
| R15 AC-47 | npm ci w/o legacy peers | static | `npm ci` (Windows); CI at push | — |
| R16 AC-48/49 | bs3 13 on prod copy | one-off | agent read script on scratch copy; operator hash one-liner | — |
| R17 AC-50..54 | behavior-neutral proof | gate tools | `check:commits`, `check:recordings-compared`, `check:census`, `.planning/audit/tools/check.ts` | ✅ |

### Sampling Rate
- **Per task commit:** that change's own tests only (D-02).
- **Per wave merge:** the full gate (`npm test`, `check:recordings-compared`, `check:commits`, `check:census`, plus knip / cycles / format:check once they exist).
- **Phase gate:** the full gate green on Node 26.14.0 before `/gsd-verify-work`. CI on push.

### Wave 0 Gaps
- [ ] `knip.json`, `.dependency-cruiser.cjs`, `.prettierrc.json`, `.prettierignore` + npm scripts `knip`, `check:cycles`, `format`, `format:check`
- [ ] Env-loader unit test (AC-14) and first-import source test (AC-13)
- [ ] Alert-builder test (AC-17), written failing first (D-02: a failing test comes first for CLEAN-05)
- [ ] `.env.example` sync test (AC-25)
- [ ] `check-empty-files.sh` railed-child test (AC-26), failing first
- [ ] Fork harness: zero-executed check, shared tripwire usage, child-env test flip (AC-27..29), failing first where they are fixes
- [ ] Node-floor helper test + db-upgrade floor test (AC-41)

## Security Domain

`security_enforcement` is not set in `.planning/config.json`, so it counts as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (dashboard session token) | `crypto.randomUUID()` replaces `uuid` v4 (CSPRNG, same format) |
| V3 Session Management | no change | — |
| V4 Access Control | no | — |
| V5 Input Validation | no change | — |
| V6 Cryptography | yes (token generation) | Node `crypto`, never hand-rolled |
| V14 Configuration / dependencies | yes | `npm audit --omit=dev` 0 without suppression (AC-61); exact-pinned contracts tooling; overrides only to registry versions already in the tree (`$ethers`, `$ws`) |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Hardhat child inherits real keys | Information disclosure | `buildHardhatChildEnv` without `PRIVATE_KEY`/`DEPLOY_PRIVATE_KEY`/`ALCHEMY_URL`; config skips dotenv under the harness (AC-27, AC-59) |
| Real `.env` read during tests | Information disclosure | SAFE-02 rails; loader VITEST gate (AC-15, AC-66) |
| Real secrets copied into `.env.example` | Information disclosure | Hand-authored defaults only; P11 judgment (AC-65) |
| Supply-chain: new dev tools | Tampering | Legitimacy audit above; no install scripts; one human-verify checkpoint |
| Ignition record altered during move | Tampering | `-text` attribute + sha256 vs SAFE-01 manifest (AC-34); D-STOP-THE-LINE on any diff |
| Mainnet touched by Hardhat | Elevation | P4: no `--network` runs; fork only, with the `chainId` tripwire (AC-29, AC-58) |

## Sources

### Primary (HIGH confidence)
- Repo source read this session (Read tool): `src/main.ts:236-242`, `src/config.ts:1-6`, `src/utils/logger.ts`, `src/utils/notifier.ts:16-21`, `src/utils/db.ts:13-16`, `src/utils/honeypot/types.ts:29-65`, `src/bot.ts:2352, 2391-2394, 2762, 2784-2787`, `src/utils/dbSchema.ts:14`, `scripts/db-upgrade.ts:106-111`, `scripts/backup-state.ts:80-89, 192-203`, `hardhat.config.ts:1-10, 96-103`, `tsconfig.json`, `.gitignore:36-41`, `test/fork/setup.ts:17-28`, `scripts/signing-census-exceptions.json:3`
- Tool runs this session (repo unchanged): dependency-cruiser 18.9.1 cycle run; knip 6.54.0 default + production runs; `npm audit --omit=dev --json`; `npm ls ethers/ws/uuid`; `git ls-files --eol`; Prettier churn measurement on HEAD blobs; scratch installs of the target root and contracts manifests with npm 11.21.3
- npm registry (`npm view`): every version, engines, scripts and dependencies cited
- https://nodejs.org/dist/index.json: Node 26.14.0 / npm 11.21.3 / modules 147
- Context7 `/tailwindlabs/prettier-plugin-tailwindcss`, `/websites/knip_dev`, `/sverweij/dependency-cruiser`, `/prettier/prettier`, `/vitest-dev/vitest` (v4.1.12)
- dotenv 18.0.10 tarball (`dist/index.cjs`, `dist/index.d.ts`, `dist/config.cjs`), inspected in an isolated scratch folder

### Secondary (MEDIUM confidence)
- github.com/WiseLibs/better-sqlite3/releases (v12.11.1-v13.2.0)
- github.com/motdotla/dotenv CHANGELOG (17.2.0-18.0.10)
- github.com/ethers-io/ethers.js CHANGELOG (6.17.0)
- raw.githubusercontent.com/axios/axios/v1.x/CHANGELOG.md (1.11-1.22, first 100k chars)
- nodejs.org/en/blog/release/v25.0.0 (Corepack no longer distributed)

### Tertiary (LOW confidence)
- pnpm PR #16448 (ESM-loader routing of CommonJS entries, Node 18-26), used only for the ts-node risk note

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Every version was checked against the registry today, and both manifests were installed with the CI npm version.
- Architecture: HIGH for the touch lists, the env inventory and the cycle edges (measured). MEDIUM for the anti-rug cycle break design (it needs the planner's full read of detector.ts 975-1130).
- Pitfalls: HIGH for the recording, gate-tool and backup-state conflicts (read in source). MEDIUM for Node 26 runtime behaviour (not installed).

**Research date:** 2026-12-08
**Valid until:** 2026-12-22 (fast-moving: helmet/knip/dependency-cruiser released today; Node 26.x patch releases roughly every 2-3 weeks)
