# Phase 25: Behavior-Neutral Cleanup & Dependencies - Context

**Gathered:** 2026-12-08
**Status:** Ready for planning

<domain>
## Phase Boundary

Normalize, format and de-junk the repo, remove the audited dead code and both import cycles, load env once and first, move the contracts tooling into its own `contracts/` package on Hardhat 2, bring the root runtime dependencies to latest with zero production vulnerabilities and a clean `npm ci`, and switch the project to Node 26. Every commit is behavior-neutral except the single CLEAN-05 alert fix.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**17 requirements are locked.** See `25-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `25-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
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
- **Added by this discussion (D-07):** deleting `scripts/addLiquidity.ts` and `scripts/deploySepoliaTest.ts`

**Out of scope (from SPEC.md):**
- `LOG_LEVEL` from `.env` (CLEAN-04's second half): Phase 29 (D-53)
- AUD-TESTI-019, -022 and -023: Phase 28
- Replacing the Flashbots library (DEPS-05): Phase 29; Phase 25 keeps the interim `ethers` override (OD-2)
- axios → native `fetch` (DEPS-F1): future; OD-3 keeps axios
- Hardhat 3, OpenZeppelin above 5.4.0, the keystore deployer key, removing real networks from the Hardhat config (AUD-CONTRACTS-001): Phase 30
- Vitest 5, ESLint 10, TypeScript 7, `@types/node` major, ESM, the CI matrix, SHA-pinned actions: Phase 26; Phase 25 only changes CI's Node version and install flag
- Dashboard dependencies, audit, knip and hardening: Phase 29; Phase 25 only formats `dashboard/src`
- The scripts audit (HYG-03) and `recover-sell-ladys.ts`: Phase 29. **Amended by D-07:** `addLiquidity.ts` and `deploySepoliaTest.ts` are no longer Phase 29; they are deleted here.
- Domain restructure, `src/utils/` removal, dependency-cruiser layer rules, a single config module, the env schema (OD-63): Phase 27
- Blocking CI gates (format, knip, audit, gitleaks, Dependabot): Phase 31
- Any live or mainnet action, or any Ignition deploy or verify: Phases 30 and 32

</spec_lock>

<decisions>
## Implementation Decisions

### Process
- **D-01 (operator, 2026-12-08):** The wave split and the plan count are the planner's call. They are bound only by the SPEC's order constraints (renormalize before `fmt:`; R10 before R11; better-sqlite3 13 before Node 26) and the full gate at the end of each wave (SPEC Constraints). No plan-count guidance is given; if many plans are justified, many is fine.
- **D-02 (operator, 2026-12-08):** No extra machinery. The process is Phase 24's D-120 as it stands:
  - A failing test comes first where a bug is fixed: CLEAN-05, R9 empty-file check, R10 fork-harness fixes.
  - Each change runs its own tests, and the full gate runs once per wave.
  - The safety rails and stop rules (D-STOP-THE-LINE) are unchanged.
  - There are no added per-commit or per-bump test runs (none after the ethers/ws/axios bumps either), no test matrices and no revert/redo proofs.
  - Cutting machinery never cuts scope: all 17 requirements stand.

### Env-first loading (R5)
- **D-03 (from Phase 24 D-53):** Env-first loading keeps today's behavior.
  - Today `src/utils/logger.ts:7` reads `LOG_LEVEL` before `.env` is loaded, so the `.env` value is ignored. It stays ignored until Phase 29. The mechanism is the planner's.
  - The researcher lists every other value read at module load that would change once `.env` loads first. Each one keeps today's behavior.
  - Any change in what a module sees at load time is a trace change under D-STOP-THE-LINE.

### CLEAN-05 alert (R6)
- **D-04 (operator, 2026-12-08):** In both the V2 and V3 New-Token alerts, the honeypot line reads `Honeypot check: passed (<method>)`.
  - `<method>` is the gating result's `evidence.method` (`on-chain-contract` or `eth_simulateV1`).
  - The alert builder renders `failed (<method>)` for `unsafe` and `unknown (<method>)` for `unknown`, so AC-17's test can pass each verdict.
  - It replaces `Honeypot: Yes/No`. The BuyTax/SellTax lines are unchanged.
- **D-05 (2026-12-08):** The decision log carries the same verdict and method as the alert. Its exact shape is the planner's call: nothing outside `src/bot.ts` and its tests reads `isHoneypot`. The `isHoneypot ||` term in both skip conditions (`src/bot.ts:2393`, `:2786`) goes with the constant.
- **D-06 (2026-12-08):** The CLEAN-05 decision card (new, in `.planning/audit/decisions/`) records D-04 and D-05 as the operator's ruling of 2026-12-08.
  - Fact (grep, 2026-12-08): the golden-master recordings under `test/realpath/recordings/` contain neither the alert text nor `isHoneypot`. "Honeypot" appears only in three `env/*_HONEYPOT_CHECKER_ADDRESS.json` files.
  - So the `behavior:` commit is expected to change no recording, and AC-17's new test carries the proof.

### Contracts package & legacy scripts (R11)
- **D-07 (operator, 2026-12-08):** Delete `scripts/addLiquidity.ts` and `scripts/deploySepoliaTest.ts` in Phase 25.
  - This rules card OD-70 (proposed id SCRIPTS-03) for these two scripts only. `recover-sell-ladys.ts`, also on that card, stays with Phase 29.
  - Reason: both import `../artifacts/contracts/...` and only load today from stale gitignored build output. They sign with the bot's `PRIVATE_KEY` on `ALCHEMY_URL` (AUD-SCRIPTS-001), and they stop loading at all once the relocation removes the root `artifacts/`.
  - Their 10 unlocked script signing sites leave the census, each one named in the wave's gate record (AC-52).
  - AUD-SCRIPTS-001 is marked fixed with the deletion commit.
- Settled by the SPEC, not by a ruling:
  - Inside `contracts/`, every Solidity source keeps today's relative path (`contracts/contracts/*.sol`, `contracts/test/fixtures/contracts/*.sol`). AC-35's byte-identical bytecode includes the metadata hash, and that hash covers source unit names.
  - `scripts/deploy-honeypot-checker.ts` (spawns `npx hardhat ignition deploy`) moves into the package. `scripts/audit-honeypot-checker.ts` (plain ethers plus `src/chainRegistry`) stays at the root.
  - The package is standalone with its own lockfile (AC-32/AC-33), not an npm workspace.

### Prod-DB copy for better-sqlite3 13 (R16)
- **D-08 (operator, 2026-12-08):** The copy is a fresh `npm run backup:state`, run by the operator with the bot off, from a one-line command the executor gives at that point.
  - Agents never read `data/`. The agent opens only that copy, reads it under better-sqlite3 12 and then 13, and compares schema version, `journal_mode` and the persisted kill-switch value.
  - The live-file sha256 and mtime check (AC-49) is likewise an operator one-liner, since it reads `data/`.

### Cycle tool (R4)
- **D-09 (operator, 2026-12-08):** The cycle check uses dependency-cruiser.
  - It covers `src/` and `scripts/`, with `tsPreCompilationDeps: true` so type-only imports count. Dynamic imports count too: the `alphaDrop → bot` edge is an `await import('./bot')`.
  - Phase 25 starts the config with one no-circular rule, and Phase 27 extends the same config with its layer rules.
  - Fact (SPEC out of scope): dependency-cruiser, knip and Prettier run as npm scripts at the wave gates. Phase 25 adds no CI step; it changes only CI's Node version and install flag.

### Node 26 (R13)
- **D-10 (operator, 2026-12-08):** The operator installs Node 26 with `nvm install <26.x.y>`, never `nvm use`, from a one-line command the executor gives at that point.
  - The executor then verifies the new `node.exe` by its absolute path, and checks that the default `node -v` (today the global 24) is unchanged.
  - The version is the current Node 26 LTS release at planning time, pinned exactly in `.nvmrc`.

### Rulings at plan-phase (operator, 2026-12-08, from 25-RESEARCH.md Open Questions 1 and 4)
- **D-11 (AC-13 scope):** AC-13 means every entry point that loads env today does so as its first import, through the one shared loader. Scripts that never read `.env` today (for example `backup-state`, `verify-prod-untouched`, `forensic-db`, the `check-*` gate tools) keep not reading it. A test lists those env-free scripts by name. The SPEC's AC-13 wording gets a clarifying note that cites D-11. Operator answer: "Only scripts that use env (Recommended)".
- **D-12 (package legitimacy):** The operator approves the whole flagged list now: prettier, knip, dependency-cruiser, better-sqlite3, axios, helmet and ws. Each was flagged only because its newest release is days old (25-RESEARCH.md § Package Legitimacy Audit). The plan records this approval and does not stop mid-run for it. Runtime deps go to latest per AC-44; prettier and dependency-cruiser also take their latest release. Operator answer: "Confirm all now (Recommended)".

### Rulings after the code review (operator, 2026-12-10, from 25-REVIEW-FIX.md "Needs operator ruling")
- **D-13 (OD-77; operator, 2026-12-10):** The env loader (`src/env/loadEnv.ts`) takes four behavior changes from 25-REVIEW: WR-01 (a stderr line when `.env` is missing or unreadable, ENOENT told apart from any other error), WR-30 rest (one stderr line with the count of keys `.env` supplied, replacing dotenv 17's lost banner), IN-01 rest (dotenv's encoding, debug and fast options pinned) and IN-02 (an own-property check in place of `in`). Operator's words: "Apply all four now (Recommended)". The option they chose said: "Behavior commits under one new decision card, like CLEAN-05. Any recording that captures stderr gets re-recorded through the same card."
  - Recordings under `test/realpath/recordings/` may change only in a `behavior(25-review)` commit that cites OD-77, and only where a pinned realpath run shows a difference this change caused.
- **D-14 (OD-78; operator, 2026-12-10):** Three alert and API behavior changes from 25-REVIEW: IN-07/IN-90 (the reorg re-arm "NOT re-armed" alert in `src/exitEngine.ts` gives the real failure reason), PRE-A1 (`src/api/middleware/auth.ts` type-checks `apiKey`, so a malformed key gets a 4xx, not a 500) and PRE-A2 (`src/bot.ts`: the V2 New-Token alert is sent after the safety-bank verdict and skipped when the checks fail, as V3 does). Operator's words: "Apply all three now". The option they chose said: "Behavior commits under a decision card. PRE-A2 likely changes the V2 recordings, which then get re-recorded through the card."
  - Recordings under `test/realpath/recordings/` may change only in a `behavior(25-review)` commit that cites OD-78, and only where a pinned realpath run shows a difference this change caused.
  - Fact (code read, 2026-12-10): the V3 handler does not skip its New-Token alert on a failed safety bank. `src/bot.ts` sends `buildV3NewTokenAlert(...)` first and only then returns on `!validMetadata || hasLimits || mutableResult.isMutable` ("Safety checks failed, skipping V3 snipe"), as V2 does. So "as V3 does" does not hold, and PRE-A2 is not applied until the operator rules on it with this fact.
  - PRE-A2 re-ruling (operator, 2026-12-10), asked with that fact (both handlers send the New-Token alert before the safety bank's verdict): the alert is sent only after the bank passes, on the V2 and the V3 handler alike, and skipped when it refuses. Operator's words: "Fix v2 and v3, but please no agent right now. Just do it yourself".
- **D-15 (operator, 2026-12-10):** IN-08 rest, IN-09 and IN-06 rest from 25-REVIEW are closed, not applied: rulings D-04 and D-05 and acceptance criterion AC-14 stand, and the env baseline recording is not re-recorded. Operator's words: "Keep rulings, close them (Recommended)".

### Claude's Discretion
- The wave and plan breakdown (D-01).
- The env loader module and its once-only guard (dotenv 18 with `quiet: true` is locked by R14), and how `LOG_LEVEL` stays ignored (D-03).
- How the `alphaDrop → bot → telegramListener` cycle is broken, for example by passing the bot's handlers in. `.planning/research/SUMMARY.md` proposes extracting `src/anti-rug/registry.ts` for the anti-rug cycle.
- The knip config. It declares entry points only and has no ignore entries for `src/` or `scripts/` (P2).
- The decision-log field shape (D-05), and where the alert builder lives so AC-17 can call it.
- Prettier options within R2's scope, and internal file names inside `contracts/`.

### Traceability edits this phase makes
- `25-SPEC.md` Boundaries: the two legacy scripts move from out of scope to in scope (D-07).
- ROADMAP Phase 29 and REQUIREMENTS HYG-03 wording: no longer list `addLiquidity.ts` / `deploySepoliaTest.ts`, if they name them.
- Card `.planning/audit/decisions/OD-70.json` (and `proposed/SCRIPTS-03.json`): D-07 ruling for the two scripts; `recover-sell-ladys.ts` part stays open.
- New CLEAN-05 card (D-06) and new OD-13 card (SPEC R13).
- `.planning/audit/census/signing-sites.json`: removed sites named (D-07 plus any dead `src/` site, e.g. `tokenSafety.ts` `simulateSell`).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase contract
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-SPEC.md` — Locked requirements, boundaries, 66 acceptance criteria, prohibitions — MUST read before planning
- `.planning/ROADMAP.md` §"Phase 25", §"Phase 26" (CI-04 / OD-13 edits), §"Phase 29" (HYG-03, DEPS-05, LOG_LEVEL), §"Operator Decision Index (v7.0)"
- `.planning/REQUIREMENTS.md` — CLEAN-01..05, HYG-01/02/03, HH-01, DEPS-01..06, CI-04

### Prior rulings that bind this phase
- `.planning/phases/24-capital-safety-fixes/24-CONTEXT.md` — D-53 (OD-9 delete raceTelemetry; OD-10 LOG_LEVEL to Phase 29), D-120 (process), D-260
- `.planning/phases/24-capital-safety-fixes/24-DISCUSSION-LOG.md` §"Plan-phase follow-up 2" — "The planner decides the plan count."
- `.planning/STATE.md` §"Operating Notes" — Node by absolute path (D-21 practice), bot OFF for v7.0, `ignition/deployments/` tracking and CRLF note

### Audit register and cards
- `.planning/audit/findings/AUD-SCRIPTS-001.json` — the two legacy scripts (D-07)
- `.planning/audit/decisions/OD-70.json`, `.planning/audit/decisions/proposed/SCRIPTS-03.json` — card ruled in part by D-07
- `.planning/audit/findings/AUD-BUY-009.json` — CLEAN-05
- `.planning/audit/findings/AUD-CENSUS-001.json`, `.planning/audit/census/signing-sites.json` — signing census (AC-52, D-07)
- `.planning/audit/findings/AUD-OD21-001.json`, `AUD-TESTI-017.json`, `AUD-TESTI-021.json`, `AUD-TESTI-024.json`, `AUD-ROOT-001.json`, `AUD-ROOT-004.json`, `AUD-ROOT-005.json`, `AUD-ROOT-007.json`, `AUD-SCRIPTS-010.json`, `AUD-EXIT-012.json`, `AUD-BUY-026.json`, `AUD-TX-013.json` (all under `.planning/audit/findings/`)
- `.planning/audit/tools/check.ts` — register check (AC-54)

### Research
- `.planning/research/SUMMARY.md` — anti-rug `registry.ts` extraction (cycle #1), duplicate-module-instance pitfall

### External docs (from research during discussion)
- dependency-cruiser options reference (`tsPreCompilationDeps`): https://github.com/sverweij/dependency-cruiser/blob/main/doc/options-reference.md

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scripts/backup-state.ts` (SAFE-01): raw-byte copy of `data/` and `ignition/deployments/` with a SHA-256 manifest. It never opens the DB, so it is the D-08 copy tool. Two conflicts the planner must order or fix: it requires `.bot-state.json.bak` at the repo root, which R7 relocates, and it refuses any Node but 22 (ABI check), which R13 changes.
- `test/fork/helpers/hardhatChildEnv.ts` (Phase 22): it already builds the Hardhat child env from `test/.env.test`, the OS essentials, and `ETH_FORK_RPC_URL`/`ALLOW_REAL_MAINNET` only. The remaining AUD-TESTI-017 gap is in `hardhat.config.ts`: unconditional `dotenv.config()` and the `ALCHEMY_URL` fallback in `networks.hardhat.forking`.
- Phase 23 gate tools: `npm run check:commits`, `check:recordings-compared`, `check:census`, `check:vi-mock`.

### Established Patterns
- `src/main.ts` `readStartEnv` (around lines 229-242) reads `.env` into a private object, so `process.env` stays untouched before the single-instance lock. Its comment documents the logger-before-config load order that D-03 preserves.
- `src/config.ts:6` and `src/utils/notifier.ts:17` load env with `if (!process.env.VITEST) dotenv.config()`.
- The honeypot gate returns early on any verdict other than `safe` (`src/bot.ts` around 2280-2312 for V2), so the New-Token alert only ever sees `safe`. Types: `src/utils/honeypot/types.ts:51`.

### Integration Points
- CLEAN-05: constants at `src/bot.ts:2352` (V2) and `:2762` (V3); alerts at `:2391` and `:2784`; skip conditions at `:2393` and `:2786`.
- Cycle 2: `src/alphaDrop.ts:55,66` (`await import('./bot')`), `src/telegramListener.ts:9`, `src/bot.ts:134`.
- Cycle 1: `src/exitEngine.ts:34` imports `anti-rug/detector`, and `src/anti-rug/exitTrigger.ts:59` and `src/anti-rug/dryRunOutcomes.ts:26` import `exitEngine`.
- Hardhat paths that move with R11:
  - `hardhat.config.ts`
  - `ignition/modules/HoneypotChecker.ts`
  - `ignition/deployments/`
  - `test/fixtures/contracts/*.sol`
  - `scripts/deploy-honeypot-checker.ts`
  - `scripts/backup-state.ts`
  - `test/integration/fixtures/tempRepo.ts`
  - `test/fork/setup.ts` (spawn)
  - fork tests reading `../../artifacts/contracts/...`
  - `test/integration/honeypotDeploy.eth.test.ts`
  - `test/realpath/triage/AUD-SCRIPTS-001.test.ts`, which tests the scripts D-07 deletes
  - CI contracts jobs (compile/slither/mythril)
- Gitignored root build output that must not survive the move (AC-36): `artifacts/` (it holds stale `UniswapV2*` artifacts), `cache/`, `typechain-types/`.

</code_context>

<specifics>
## Specific Ideas

- The operator's standing objection is to extra process machinery (repeated test runs, test matrices, undo/redo proofs per change), not to how many plans there are and not to scope (D-01, D-02).
- Operator-run steps are each given as a single one-line command at the point they are needed: `backup:state` (D-08), the live-file hash check (AC-49), `nvm install` (D-10).

</specifics>

<deferred>
## Deferred Ideas

None — the discussion stayed within phase scope. (`recover-sell-ladys.ts`, the rest of card OD-70, stays with Phase 29 as already planned.)

</deferred>

---

*Phase: 25-behavior-neutral-cleanup-dependencies*
*Context gathered: 2026-12-08*
