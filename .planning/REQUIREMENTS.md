# Requirements: Crypto Snipe Bot — v7.0 Full Audit & Modernization

**Defined:** 2026-11-06
**Core Value:** Reliably detect, validate, and profitably snipe new token listings across multiple EVM chains with proper risk management — the bot must never lose money to preventable bugs, race conditions, or security flaws.

**Milestone contract:** Bot stays OFF for the whole milestone. Trading behavior is preserved by default; any behavior change is an explicit, logged operator decision (decision card with an ID). Capital-safety (S0/S1) findings follow D-STOP-THE-LINE — re-surface to the operator, never auto-defer. Research: `.planning/research/SUMMARY.md` (28 unconfirmed audit candidates, 25 open operator decisions OD-1..OD-25).

## v1 Requirements (this milestone)

### Safety Rails (SAFE)

- [x] **SAFE-01**: Ignition deployment state (`ignition/deployments/`, incl. gitignored `journal.jsonl` + per-future artifacts) and `data/` (`bot.db` + `-wal` + `-shm` together, or checkpoint + `db.backup()`) are backed up outside the repo with a verified hash manifest before any `npm install`, Hardhat invocation, sweep, or relocation; `ignition/deployments/` is then tracked in git (OD-21).
- [x] **SAFE-02**: Test runs cannot read the real `.env`, open `data/bot.db`, reach the network, or send Telegram alerts — enforced by a dummy test env, a prod-DB tripwire that throws under Vitest, an outbound-network deny, and a notifier that refuses to send under Vitest; each rail is proven by a test that fails if the rail is removed.
- [x] **SAFE-03**: Lock/registry singletons (`withNonceLock`, sell lock, ExitWorker, anti-rug registry) throw on duplicate load in one process (e.g. `Symbol.for` guard catching Windows path-casing aliases), and `forceConsistentCasingInFileNames` is enabled in every tsconfig.
- [x] **SAFE-04**: A second bot process for the same wallet refuses to start (single-instance process lock acquired at boot).
- [x] **SAFE-05**: The bot refuses to boot against a DB whose `user_version` is newer than the code supports, and refuses to silently create a fresh DB in production (absolute `DB_PATH` resolution, refuse-to-create).
- [x] **SAFE-06**: CI fails if any `vi.mock` path in the suite does not resolve to an existing module (a moved file cannot turn a mock into a silent no-op).
- [x] **SAFE-07**: Before/after baselines are captured and committed: `npm ls`, `npm audit`, ESLint counts by rule and file, per-project test counts, coverage file list, `data/bot.db` checksum.

### Audit (AUDIT)

- [x] **AUDIT-01**: A findings register (`AUDIT-FINDINGS.md`) covers `src/`, `dashboard/`, `test/`, `scripts/`, and contracts tooling; every entry has severity (S0–S4), capital-impact class, evidence, a mandatory "sibling sites checked" field, and lifecycle status (candidate → confirmed → decided → fixed → verified, or NOT-A-BUG).
- [x] **AUDIT-02**: All 28 research-surfaced candidates (SUMMARY.md §Audit Candidates) are triaged to confirmed (RED real-path test or fork script) or NOT-A-BUG (with evidence).
- [x] **AUDIT-03**: The EVM trading-bot bug-class sweep is completed and recorded: BigInt/Number mixing, `||` vs `??` with 0n/''/0, token decimals, slippage/minOut, deadlines, approvals, nonce management, reorgs, receipt status, WS reconnect/backfill, unhandled rejections, timer leaks, SQLite transaction boundaries and crash consistency, idempotent exits, TOCTOU, gas/fee ceilings, key handling, env validation, API auth/CORS, Telegram trust.
- [x] **AUDIT-04**: A thresholds/magic-number inventory lists every trading parameter with current value, source, and rationale; questionable design (thresholds, race windows, fragile patterns) is flagged with a recommendation.
- [x] **AUDIT-05**: Every behavior-changing recommendation is an operator decision card in `OPERATOR-DECISIONS.md`, decided before implementation; no trading-behavior change lands without a cited decision ID.
- [x] **AUDIT-06**: Commit taxonomy is enforced: `refactor:` / `lint:` / `fmt:` / `deps:` commits produce zero decision-trace diff; `behavior:` commits cite a decision ID.
- [ ] **AUDIT-07**: Every confirmed S2–S4 finding in the register is fixed with a RED-then-GREEN test (real-path for money-path code) or closed by an explicit operator won't-fix decision before the re-entry gate — none deferred automatically (covers e.g. base-fee derivation, DEX-listener backfill/heartbeat, stale buy deadline, fee-on-transfer sell variant, reorg handling, `.wait()` error classification, non-transactional state changes, symbol/name injection, key/log redaction, when confirmed below S1).

### Characterization (CHAR)

- [x] **CHAR-01**: A real-path test harness exists: real ethers, fake JSON-RPC transport, real in-memory SQLite running the real migrations, fixed clock; only logger, notifier, broadcaster, relay HTTP, and clock are mocked.
- [x] **CHAR-02**: A golden-master decision trace (`op` logs, submitted tx requests/calldata, DB writes) is captured for V2 and V3 buys, every exit type (trailing, partial, stop-loss, urgency, anti-rug), the risk gate, and fee/gas computation; existing suspected bugs are tagged `SUSPECT(<finding-id>)`, not silently locked in.
- [x] **CHAR-03**: An env-matrix snapshot covers config and chain-registry parsing for `{unset, '', '0', 'abc', valid}`.
- [x] **CHAR-04**: Tests pin boot/resume/arm ordering, listener counts, same-block ordering, singleton identity, and a signing-site census proving every signing path goes through `withNonceLock` (with a positive `>= N` count assertion).
- [x] **CHAR-05**: DB migration golden tests run the real migrations v0→v7 and v4→v7; the test DB helper uses the real migrations (no hand-duplicated schema at `user_version = 4`).
- [x] **CHAR-06**: Source-text (grep-the-file) tests are converted to path-agnostic behavioral checks.

### Capital-Safety Fixes (CAP)

Each requirement is satisfied by one of: (a) confirmed with a failing real-path test committed before the fix commit, which then passes, with one full railed suite run at the end of each gate and no independent re-run of each proof (D-255, the D-61/D-120/D-252 rule); (b) NOT-A-BUG with evidence in the findings register; or (c) an explicit operator decision where noted. Fixes land on the current layout, before the restructure.

- [x] **CAP-01**: A buy that landed on-chain is never recorded as failed; post-submit bookkeeping errors still arm exit monitoring and anti-rug (V2 and V3 handlers).
- [x] **CAP-02**: A buy whose price quote fails, or whose slippage cannot be computed, is skipped — never submitted with `minOut = 0` (OD-15).
- [x] **CAP-03**: Private sells (V2/V3, full and partial) use the operator-decided minOut policy (OD-14); no unbounded `amountOutMin = 0` except where the decision explicitly allows it.
- [x] **CAP-04**: Two detection events for the same token (WS + HTTP, V2 + V3 pools, Telegram + factory) cannot both produce a buy — the dedup reservation is atomic and precedes submission.
- [x] **CAP-05**: An unhandled promise rejection cannot silently take down exit or anti-rug monitoring: per-handler containment (`void p.catch(escalate)`) plus a global `unhandledRejection` handler that alerts and triggers controlled shutdown (OD-6).
- [x] **CAP-06**: Invalid numeric env values (e.g. `MAX_OPEN_POSITIONS=ten`) fail boot instead of disabling risk limits; the risk manager, config, and dashboard routes share one validated parser.
- [x] **CAP-07**: An exit monitor that cannot obtain an initial price retries with alerting instead of leaving the position without routine exit monitoring.
- [x] **CAP-08**: Exit pricing is correct for tokens of any decimals (the price probe uses token units), and an entry price of 0 cannot disable stop-loss or trailing-stop comparisons.
- [x] **CAP-09**: The Telegram listener acts only on explicitly allowed senders/channels with defined AND/OR semantics; an empty allowlist denies (OD-16).
- [x] **CAP-10**: Re-entrant acquisition of `withNonceLock` on the same wallet throws instead of deadlocking, and lock waits are bounded with an alert (OD-17).
- [x] **CAP-11**: An anti-rug emergency sell is never blocked behind an in-flight buy escalation holding the wallet's nonce lock (priority lane or abortable escalation, OD-17).
- [x] **CAP-12**: Stopping a chain from the dashboard does not disarm anti-rug monitoring for held positions (H1, `api/routes/chains.ts`) (OD-11).
- [x] **CAP-13**: Each chain WebSocket has a single owner; a reconnect re-arms every subscriber (DEX listeners and anti-rug) without orphaning or leaking providers (H2) (OD-11).
- [x] **CAP-14**: A crash between buy submission and the trade-row write cannot leave an untracked position: write-ahead pending-buy intent row + boot reconciliation (schema 7→8) and `synchronous=FULL` (OD-18) — or NOT-A-BUG if the audit proves the window is closed.
- [x] **CAP-15**: Token approvals respect the fee ceiling and are submitted privately, so sell intent does not leak to the public mempool (or an operator decision records why not).
- [x] **CAP-16**: The dead `tokenSafety.simulateSell` path (which sends a real `approve`) and related dead approve paths (`maybeApproveForChain`) are removed.
- [x] **CAP-17**: Every other S0/S1 finding confirmed by the audit is fixed with a RED-then-GREEN real-path test or explicitly escalated to the operator — none is deferred automatically.
- [x] **CAP-18**: A second bot process for the same wallet is refused whichever OS user or `HOME`/`USERPROFILE` value it starts with: the single-instance lock moves to a location that depends on neither (AUD-TX-026, review WR-02), or an operator decision records why the per-user lock stays. The `src/utils/processLock.ts` header comment, which still says no environment variable can relocate the lock, is corrected in the same change.

### Pre-Move Cleanup (CLEAN)

- [x] **CLEAN-01**: `.gitattributes` (`* text=auto eol=lf`) + `git add --renormalize .` land in their own commit; Prettier (+ Tailwind plugin) is added and applied in one isolated `fmt:` commit registered in `.git-blame-ignore-revs` (excluding `contracts/`, `.planning/`, `ignition/deployments/`, fork fixtures).
- [x] **CLEAN-02**: Audited dead code is removed (legacy `tokenSafety` functions, `gasManager`, `pairDiscovery`, dead timer registrars, legacy single-arg lock overloads, `raceTelemetry` if confirmed dead per OD-9, dead imports), and knip reports no unused files, exports, or dependencies.
- [x] **CLEAN-03**: Both import cycles are removed (anti-rug registry extracted; `alphaDrop → bot → telegramListener` cycle gone), verified by a cycle check.
- [x] **CLEAN-04**: Environment loading happens exactly once as the first import of every entry point, and `LOG_LEVEL` from `.env` is honored (OD-10, behavior change after reviewing what debug logs emit).
- [x] **CLEAN-05**: New-token alerts report the real honeypot-check result (no hardcoded `isHoneypot = false` / "Honeypot: No").

### Dependencies (DEPS)

- [x] **DEPS-01**: `npm audit --omit=dev` reports 0 vulnerabilities (baseline: 11 prod, 1 critical).
- [x] **DEPS-02**: All runtime dependencies are at latest (ethers 6.17, axios 1.21, express 5.3, ws 8.22, better-sqlite3 13, dotenv 18 with `quiet: true`, pino 10.4, helmet 8.3, …), landed one major per commit; `uuid` is replaced by `crypto.randomUUID()`.
- [x] **DEPS-03**: `npm ci` succeeds without `--legacy-peer-deps` on Windows and Linux (better-sqlite3 `allowScripts`; ethers `overrides` until DEPS-05 lands).
- [x] **DEPS-04**: Unused dev dependencies are removed (typechain, chai, mocha types, toolbox extras, etc. as audited), and `packageManager` + `engines` are pinned.
- [ ] **DEPS-05**: `@flashbots/ethers-provider-bundle` is replaced by an in-repo relay client (single ethers instance; dead `getBundleStatsV2` removed), as a late isolated money-path step after characterization, fork-rehearsed, and covered by the live roundtrip (OD-2).
- [x] **DEPS-06**: better-sqlite3 13 is verified against a copy of the production DB — migrations, WAL, and kill-switch state intact.

### Toolchain (TOOL)

- [x] **TOOL-01**: Tests run on Vitest 5 with per-project test counts matching the baseline (no silently dropped files).
- [x] **TOOL-02**: ESLint 10 + typescript-eslint (`strictTypeChecked` target) is configured with an `npm run lint` script; rule policies decided up front (OD-4 inline disables, OD-5 `require-await`).
- [x] **TOOL-03**: TypeScript 7 `tsc` type-checks the root and dashboard projects; the TypeScript 6 alias (`@typescript/typescript6`) is used only by compiler-API consumers (typescript-eslint, type-coverage, dependency-cruiser), with a tracked note to remove it once typescript-eslint supports TS 7 (issue #10940; #12518 is closed and points there, Phase 26 D-15).
- [x] **TOOL-04**: tsconfigs are consolidated with `moduleResolution: nodenext`, and `test/` and `scripts/` are type-checked.
- [x] **TOOL-05**: The bot is ES modules (`"type": "module"`), ts-node is removed, and the bot and scripts run with Node built-in type stripping (`node src/….ts`); a real-Node import smoke passes for every entry point.
- [x] **TOOL-06**: A single Ctrl+C triggers only stage-1 graceful shutdown under the new start command in both Git Bash and PowerShell.
- [x] **TOOL-07**: The runbook, `package.json` scripts, and STATE.md operating notes are updated for the new start command in the same plan that changes it.
- [x] **TOOL-08**: A lefthook pre-commit hook runs format check and lint on staged files.

### Restructure (STRUCT)

- [x] **STRUCT-01**: `src/` is organized by domain (`infra`, `config`, `chain`, `safety`, `risk`, `submission`, `exit`, `anti-rug`, `execution`, `detection`, `ops`, `api`, `app`), and `src/utils/` no longer exists.
- [x] **STRUCT-02**: `bot.ts`, `anti-rug/detector.ts`, `exitEngine.ts`, `chainRegistry.ts`, and `preflight.ts` are split into focused modules, and no `src/` file exceeds 400 lines (comments excluded).
- [x] **STRUCT-03**: The restructure is done as pure-move commits followed by split commits, each with zero decision-trace diff, with every importer and `vi.mock` specifier updated in the same commit and no compatibility shims at old paths.
- [x] **STRUCT-04**: Only `app/main.ts` starts anything; importing any other module has no side effects beyond declarations (explicit `init()` replaces import-time DB open/migrate, dotenv, and `db.prepare`).
- [x] **STRUCT-05**: dependency-cruiser enforces in CI the dependency-direction matrix, no cycles, and money-path rules: every signing call goes through the nonce-authority signer module, snipe paths cannot reach public-mempool submission, and `api/` is a leaf.
- [x] **STRUCT-06**: Functions over the size limit are decomposed; money-path functions (`executeFullSell`, snipe handlers, `executeDeliberateBuy`) only with characterization + RED tests and operator sign-off (OD-12).

### Code Quality (QUAL)

- [x] **QUAL-01**: ESLint reports zero errors and zero warnings under `strictTypeChecked` across `src/`, `test/`, `scripts/`, and `dashboard/`, with zero inline disables in `src/` (baseline: 350 errors / 22 warnings).
- [x] **QUAL-02**: No floating or misused promises remain; every former site is classified in the register and fixed per the agreed policy (no `await` added inside event handlers or poll loops in lint commits; listener identity preserved for `.off()`).
- [x] **QUAL-03**: Contract calls use typed bindings with runtime asserts at money-math boundaries; no `as number` / `as bigint` casts on contract results (OD-20).
- [x] **QUAL-04**: A single validated config module with read-through accessors is the only reader of `process.env`; no `process.env.X!` assertions outside it.
- [x] **QUAL-05**: Poll loops cannot overlap (no concurrent `setInterval(async …)` cycles), and a disposables registry owns every timer.
- [x] **QUAL-06**: type-coverage is ≥ 99% and enforced in CI as a ratchet.
- [x] **QUAL-07**: `noUncheckedIndexedAccess` is enabled (in its own commit).

### Tests (TEST)

- [x] **TEST-06**: Tests that mock the mechanism under test (the 30 `vi.mock('ethers')` files and nonce/tx/MEV/exit mechanism mocks) are rewritten as real-path tests, and a CI guard bans `vi.mock` of mechanism-set modules.
- [x] **TEST-07**: Dead, duplicate, and source-text tests are pruned.
- [x] **TEST-08**: fast-check property tests cover minOut bounds, fee-ceiling clamp, env parsers, `priceMultiple`, `withNonceLock` interleavings, and at most one buy/sell per `chain:token`.
- [x] **TEST-09**: A Stryker mutation-score baseline is measured and recorded for the money-math modules (no CI break threshold this milestone).
- [x] **TEST-10**: Per-glob coverage floors on money paths (buy, exit, anti-rug, nonce, submission) are set from post-rewrite measurement, ratchet-only, and enforced in CI.
- [ ] **TEST-11**: The mainnet-fork suite passes on the new toolchain and Hardhat 3.

### Contracts Tooling (HH)

- [x] **HH-01**: Contracts tooling is isolated in its own `contracts/` package — first as a pure relocation on Hardhat 2 — with the fork harness and fork-test artifact paths updated.
- [ ] **HH-02**: The contracts package runs Hardhat 3 with only Ignition, Verify, and Keystore plugins, and compiler profiles (`evmVersion`, optimizer) pinned identically in `default` and `production` so build output is deterministic and matches the deploy profile.
- [ ] **HH-03**: Ignition v3 reads the existing ETH `chain-1` deployment record without altering it — verified on a copy, with byte-identical `deployed_addresses.json` and `journal.jsonl` afterward.
- [ ] **HH-04**: The Slither and Mythril CI jobs run against Hardhat 3 build output (or a direct solc compile) and still fail on medium+ findings.
- [ ] **HH-05**: The deployer key is out of `.env` (Hardhat keystore / `configVariable`), and no mainnet network is present in the default config (OD-22).

### ETH Checker Redeploy (HONEY)

- [ ] **HONEY-13**: The hardened `HoneypotChecker` (18-REVIEW-FIX Solidity hardening, latest `@openzeppelin/contracts`) is deployed to ETH mainnet at a new address under a new Ignition deployment id, after a successful Sepolia rehearsal, following the high-stakes-ops protocol (step-by-step verify, address checks); it is Etherscan-verified, Slither/Mythril clean, and the contractual re-audit is complete.
- [ ] **HONEY-14**: The new checker is validated read-only on ETH mainnet (`eth_call` against known-good and known-honeypot tokens, V2 and V3) before the bot switches to it; the committed config default and preflight code-at-address check are updated, and the old address is documented as retired.

### Dashboard (DASH)

- [ ] **DASH-05**: Dashboard dependencies are at latest (React, Vite, Tailwind, lucide, …) with TS 7 typecheck and lint clean.
- [ ] **DASH-06**: Contract tests assert the dashboard API response shapes that the UI consumes.
- [ ] **DASH-07**: Dashboard auth, CORS, and Host handling are hardened: Host allowlist, no LAN bind from an empty `DASHBOARD_HOST`, login rate limiting, and an idempotent emergency-sell.
- [ ] **DASH-08**: The dashboard bundle is served from an absolute path independent of the working directory.

### Repo Hygiene (HYG)

- [x] **HYG-01**: `.DS_Store` and `.idea/` are untracked and gitignored, and stale root files (`cookies.txt`, `.bot-state.json.bak`) are removed or relocated; sweeps never touch `data/`, `.env*`, or `ignition/deployments/`, and include `.claude/worktrees/agent-*/`.
- [x] **HYG-02**: `package.json` metadata is correct (no nonexistent `main`; name, version, `engines`, `packageManager`) and `.nvmrc` is present.
- [ ] **HYG-03**: `scripts/` is audited: broken scripts are removed or fixed, and any script that signs transactions goes through the nonce lock and kill-switch or is guarded by the single-instance process lock.

### CI

- [ ] **CI-01**: CI blocks on static gates — format check, lint (`--max-warnings 0`), TS 7 typecheck, knip, dependency-cruiser, type-coverage — each turned blocking only once its baseline is zero, with no allowlists.
  - (Phase 28 delivers the blocking CI steps for lint, the format check and type coverage, each from the commit where it is clean (28-SPEC.md R13); the rest of CI-01 stays with Phase 31.)
- [ ] **CI-02**: CI blocks on test gates — unit, integration, money-path coverage floors, mock-path and mechanism-mock guards, and the real-Node import smoke.
  - (Phase 28 delivers the blocking CI steps for the fake ban and the money-path coverage floors (28-SPEC.md R13); the rest of CI-02 stays with Phase 31.)
- [ ] **CI-03**: CI covers supply chain — `npm audit --omit=dev` plus `npm audit signatures`, a weekly scheduled prod audit, a one-time full-history gitleaks scan plus a CI secret scan, and Dependabot (grouped, with cooldown).
- [x] **CI-04**: GitHub Actions are at current versions pinned by commit SHA, workflows use `permissions: contents: read`, and tests run on Node 26 (OD-13, ruled in Phase 25).

### Docs (DOCS)

- [ ] **DOCS-01**: `docs/ARCHITECTURE.md` documents the module map, dependency-direction rules, and the invariants list (nonce authority, private snipes, fail-closed checker, single anti-rug listener, exit mutex, schema version, persisted kill-switch).
- [ ] **DOCS-02**: The README supports a cold start: setup, an env reference checked against the config schema, start/stop/preflight/pause/resume commands, and an explicit "there is no dry-run mode" warning.
- [ ] **DOCS-03**: ADRs in `docs/adr/` are backfilled for the load-bearing decisions (e.g. D-NONCE-AUTHORITY-ALL, private snipes, fail-closed `HoneypotResult`, D-EVIDENCE-BAR), with rationale moved out of code comments before those comments are removed.
- [ ] **DOCS-04**: The runbook (`docs/operations/`) is current, and CI checks that every `npm run X` it names exists.

### Live Re-Proof (LIVE)

- [ ] **LIVE-01**: A fork rehearsal of the full buy→monitor→sell lifecycle passes on the final entry point and runtime, using the new ETH checker.
- [ ] **LIVE-02**: Re-entry pre-flight passes: fresh shell (no `ALLOW_REAL_MAINNET` / fork / temp `DB_PATH` leftovers), env fingerprint checked, live DB backed up with `db.backup()`, `npm run preflight` green, and the bot boots paused with listeners, anti-rug arming, and the process lock verified before resume; the anti-rug dry-run state is decided (OD-19) and the Node runtime is confirmed to be the one OD-13 ruled (Node 26 per `.nvmrc`, ruled in Phase 25).
- [ ] **LIVE-03**: One small real-capital buy→monitor→sell on ETH mainnet completes with on-chain artifacts (tx hashes, DB `amount_out`, pino excerpts) and leaves the wallet flat with no stranded state — after which the bot may return to service.

## Future Requirements

Deferred past v7.0. Tracked but not in this roadmap.

- **HONEY-04**: Deploy `HoneypotChecker.sol` on BSC / Base / Arbitrum (plan 18-08; contractual re-audit). The ETH redeploy portion moved into v7.0 as HONEY-13/14.
- **ANTIRUG-15**: Resolve BSC / Base / Arbitrum V3 anti-rug allowlists (ETH resolved).
- **TOOL-F1**: Collapse to a single TypeScript 7 install, removing the TypeScript 6 alias (`@typescript/typescript6`), once typescript-eslint supports the TS 7 API (TS 7.1+). Tracked in typescript-eslint issue #10940; #12518 is closed and points there (Phase 26 D-15: keep both compilers until then).
- **TEST-F1**: Stryker mutation-score break thresholds in CI.
- **DEPS-F1**: Migrate axios to native `fetch` (OD-3).
- **CHAIN-05**: Fully-dynamic opportunity-quality-weighted capital allocation.
- **DETECT-01**: Mempool / block-0 sniping.
- **OPS-V2-01**: Synthetic-monitor canary-trade watchdog.

## Out of Scope

| Feature | Reason |
|---------|--------|
| BSC / Base / Arbitrum rollout (HONEY-04, ANTIRUG-15) | Lands next milestone on the cleaned codebase + Hardhat 3; chains stay fail-closed |
| New trading capabilities (dynamic allocation, mempool sniping, canary watchdog) | This milestone is audit + cleanup; no new behavior beyond decided fixes |
| Swapping ethers for viem | Rewrites every money path mid-cleanup; no quality gain worth the risk |
| Dashboard framework rewrite | Upgrade in place; rewrite adds risk without audit value |
| ORM / storage swap, DI containers, repository layers, Result libraries | Abstraction churn, not cleanup |
| Big-bang rewrite | Restructure is incremental pure moves under characterization |
| Global coverage-% targets | Per-glob money-path floors set from measurement instead |
| Reaching lint-zero via `eslint-disable` / `as any` | Defeats the gate; zero inline disables in `src/` |
| Replacing `withNonceLock` with ethers `NonceManager` | Established project decision (Phase 21.2) |
| Booting `src/bot.ts` to smoke-test | No dry-run mode exists; `npm run preflight` + import smoke only, live boot only at the LIVE gate |

## Traceability

Which phases cover which requirements. Populated during roadmap creation (2026-11-06). Revised the same day to 11 phases (22–32) at operator request, with the same scope plus AUDIT-07. Each requirement maps to exactly one phase; see [ROADMAP.md](ROADMAP.md) for goals, waves, and success criteria.

| Requirement | Phase | Status |
|-------------|-------|--------|
| SAFE-01 | Phase 22 | Complete |
| SAFE-02 | Phase 22 | Complete |
| SAFE-03 | Phase 22 | Complete |
| SAFE-04 | Phase 22 | Complete |
| SAFE-05 | Phase 22 | Complete |
| SAFE-06 | Phase 22 | Complete |
| SAFE-07 | Phase 22 | Complete |
| AUDIT-01 | Phase 22 | Complete |
| AUDIT-02 | Phase 23 | Complete |
| AUDIT-03 | Phase 22 | Complete |
| AUDIT-04 | Phase 22 | Complete |
| AUDIT-05 | Phase 22 | Complete |
| AUDIT-06 | Phase 23 | Complete |
| AUDIT-07 | Phase 29 | Pending |
| CHAR-01 | Phase 23 | Complete |
| CHAR-02 | Phase 23 | Complete |
| CHAR-03 | Phase 23 | Complete |
| CHAR-04 | Phase 23 | Complete |
| CHAR-05 | Phase 23 | Complete |
| CHAR-06 | Phase 23 | Complete |
| CAP-01 | Phase 24 | Complete |
| CAP-02 | Phase 24 | Complete |
| CAP-03 | Phase 24 | Complete |
| CAP-04 | Phase 24 | Complete |
| CAP-05 | Phase 24 | Complete |
| CAP-06 | Phase 24 | Complete |
| CAP-07 | Phase 24 | Complete |
| CAP-08 | Phase 24 | Complete |
| CAP-09 | Phase 24 | Complete |
| CAP-10 | Phase 24 | Complete |
| CAP-11 | Phase 24 | Complete |
| CAP-12 | Phase 24 | Complete |
| CAP-13 | Phase 24 | Complete |
| CAP-14 | Phase 24 | Complete |
| CAP-15 | Phase 24 | Complete |
| CAP-16 | Phase 24 | Complete |
| CAP-17 | Phase 24 | Complete |
| CAP-18 | Phase 24 | Complete |
| CLEAN-01 | Phase 25 | Complete |
| CLEAN-02 | Phase 25 | Complete |
| CLEAN-03 | Phase 25 | Complete |
| CLEAN-04 | Phase 25 (env-first loading); Phase 29 (LOG_LEVEL, D-53) | Complete |
| CLEAN-05 | Phase 25 | Complete |
| DEPS-01 | Phase 25 | Complete |
| DEPS-02 | Phase 25 | Complete |
| DEPS-03 | Phase 25 | Complete |
| DEPS-04 | Phase 25 | Complete |
| DEPS-05 | Phase 29 | Pending |
| DEPS-06 | Phase 25 | Complete |
| TOOL-01 | Phase 26 | Complete |
| TOOL-02 | Phase 26 | Complete |
| TOOL-03 | Phase 26 | Complete |
| TOOL-04 | Phase 26 | Complete |
| TOOL-05 | Phase 26 | Complete |
| TOOL-06 | Phase 26 | Complete |
| TOOL-07 | Phase 26 | Complete |
| TOOL-08 | Phase 28 | Complete |
| STRUCT-01 | Phase 27 | Complete |
| STRUCT-02 | Phase 27 | Complete |
| STRUCT-03 | Phase 27 | Complete |
| STRUCT-04 | Phase 27 | Complete |
| STRUCT-05 | Phase 27 | Complete |
| STRUCT-06 | Phase 27 | Complete |
| QUAL-01 | Phase 28 | Complete |
| QUAL-02 | Phase 28 | Complete |
| QUAL-03 | Phase 28 | Complete |
| QUAL-04 | Phase 27 | Complete |
| QUAL-05 | Phase 27 | Complete |
| QUAL-06 | Phase 28 | Complete |
| QUAL-07 | Phase 28 | Complete |
| TEST-06 | Phase 28 | Complete |
| TEST-07 | Phase 28 | Complete |
| TEST-08 | Phase 28 | Complete |
| TEST-09 | Phase 28 | Complete |
| TEST-10 | Phase 28 | Complete |
| TEST-11 | Phase 30 | Pending |
| HH-01 | Phase 25 | Complete |
| HH-02 | Phase 30 | Pending |
| HH-03 | Phase 30 | Pending |
| HH-04 | Phase 30 | Pending |
| HH-05 | Phase 30 | Pending |
| HONEY-13 | Phase 30 | Pending |
| HONEY-14 | Phase 30 | Pending |
| DASH-05 | Phase 29 | Pending |
| DASH-06 | Phase 29 | Pending |
| DASH-07 | Phase 29 | Pending |
| DASH-08 | Phase 29 | Pending |
| HYG-01 | Phase 25 | Complete |
| HYG-02 | Phase 25 | Complete |
| HYG-03 | Phase 29 | Pending |
| CI-01 | Phase 31 | Pending |
| CI-02 | Phase 31 | Pending |
| CI-03 | Phase 31 | Pending |
| CI-04 | Phase 26 | Complete |
| DOCS-01 | Phase 31 | Pending |
| DOCS-02 | Phase 31 | Pending |
| DOCS-03 | Phase 31 | Pending |
| DOCS-04 | Phase 31 | Pending |
| LIVE-01 | Phase 32 | Pending |
| LIVE-02 | Phase 32 | Pending |
| LIVE-03 | Phase 32 | Pending |

**Coverage:**
- v1 requirements: 101 total
- Mapped to phases: 101
- Unmapped: 0 ✓

**Mapping notes:**
- AUDIT-07 was added on 2026-11-06 at operator request. It closes the gap where confirmed S2–S4 findings had no owning requirement (CAP-17 covers only S0/S1).
- CAP-18 was added on 2026-11-09 at operator request during Phase 22 UAT. AUD-TX-026 is S3, so without a named requirement CAP-17 would not have carried it into Phase 24.
- SAFE-07 (Phase 22): before-baselines are captured in Phase 22. The same capture script produces the after-baselines at milestone close.
- CI-04 (Phase 26) sits with the toolchain rather than the blocking-gates phase. It was placed there so a Node 26 matrix leg could build a green history before the OD-13 runtime decision; OD-13 was then ruled in Phase 25 (D-10, card OD-13): Node 26 only (26.15.0, the operator's choice over the planned 26.14.0), so CI-04 tests that one version. TOOL-08 (lefthook, Phase 28) lands once lint reaches zero.

---
*Requirements defined: 2026-11-06*
*Last updated: 2026-12-07 after the Phase 24 round-2 verification (24-VERIFICATION.md, gaps_found): CAP-05, CAP-10, CAP-11, CAP-13 and CAP-17 reverted to Gaps Found (operator choice "the five"; plan 24-31 owns the gaps: CR-20, CR-22..CR-26, CR-21, T-24-11213 and their warnings); CAP-18 stays Complete with a flag: SC6 holds for same-build processes, but CR-27 (db:upgrade cannot see an older build's per-user lock) is fixed in 24-31 before any live db:upgrade; CAP-06 is a watch item on WR-88/WR-89. Previously 2026-12-05 by plan 24-29: CAP-01..CAP-18 Complete (every Phase 24 verification gap closed in 24-22..24-28; the CAP proof rule above reworded per D-255). Previously 2026-11-06 after roadmap revision (AUDIT-07 added; traceability 100/100 mapped to Phases 22–32)*
