# Crypto Snipe Bot

## What This Is

A production-ready multi-chain MEV sniper bot that detects new token listings
on decentralized exchanges (Uniswap V2/V3 and forks like PancakeSwap,
SushiSwap) across ETH, BSC, Base, and Arbitrum. It validates token safety
through a multi-stage pipeline — including an on-chain `HoneypotChecker.sol`
round-trip simulation — executes snipes with per-chain MEV protection
(Flashbots / bloXroute / passthrough) hardened for guaranteed inclusion at calm
gas, monitors open positions for liquidity-removal rugs with a frontrun-exit,
manages positions through a unified exit engine with trailing stops, partial
sells, and age-weighted urgency, and surfaces everything through a real-time web
dashboard with chain controls and emergency sell. A fail-fast preflight and a
SQLite-persisted kill-switch gate going live with real money.

## Core Value

Reliably detect, validate, and profitably snipe new token listings across
multiple EVM chains with proper risk management — the bot must never lose
money to preventable bugs, race conditions, or security flaws.

## Current State (v6.17 — shipped 2026-05-29, ETH-first)

- 24 phases total (17–21 + inserted 21.1/21.2/21.3 this milestone); 68/70 v6.17 requirements satisfied (2 deferred to next milestone)
- **Live-proven on Ethereum mainnet** — a real-capital buy→monitor→sell roundtrip closed all 6 deferred v6.16 human-verification items with on-chain artifacts (sell `0xcc7997bb…619bc605`, `amount_out = 993814525259157`)
- On-chain `HoneypotChecker.sol` (V2+V3) deployed + Etherscan-verified on ETH; broken sell-sims deleted; fail-closed `HoneypotResult` discriminated union
- Anti-rug runtime monitoring (single-listener-per-chain WS, multi-signal AND-chain, circuit breaker, 7-day dry-run default)
- Hardened MEV submission — calm-gas guaranteed inclusion (multi-builder fanout for buys, independent sell ceiling + public-mempool fallback for sells), bot-wide per-wallet nonce authority, watchdog + two-stage SIGINT, failed-exit position protection
- `src/preflight.ts` fail-fast + SQLite-persisted multi-stage kill-switch + `npm run preflight|pause|resume`
- 759/759 unit + 216 integration + mainnet-fork suites green; tsc clean ×3; GitHub Actions CI
- **Shipped config: `ENABLED_CHAINS=eth`** — BSC/Base/Arbitrum fail-closed (refuse to boot without a deployed checker address)

## Current Milestone: v7.0 Full Audit & Modernization

**Goal:** Bring the codebase up to a modern quality bar — a fresh-eyes
adversarial audit followed by a deep cleanup of structure, bugs, code quality,
tests, dependencies, tooling, and CI — without changing trading behavior except
by explicit operator decision, then re-prove it with a live mainnet roundtrip
before the bot trades again.

**Target features:**
- **Full audit** — adversarial review of `src/`, `dashboard/`, tests, scripts, and tooling producing a findings register; covers correctness bugs *and* questionable design (thresholds, race windows, fragile patterns). Behavior-changing findings surface as explicit operator decisions.
- **Deep restructure** — split `bot.ts` (2,361 lines) / `anti-rug/detector.ts` (2,295) / `exitEngine.ts` (2,045) into focused modules; reorganize `src/` by domain (detection, safety, execution, exit, anti-rug, api); dissolve the `utils/` grab-bag. Behavior locked first by characterization tests.
- **Code quality** — zero ESLint errors under type-checked rules (baseline: 350 errors / 22 warnings, incl. 26 floating + 16 misused promises); eliminate unsafe `any`, dead code, unused vars.
- **Bug fixes** — every confirmed bug fixed in-milestone; capital-safety findings get D-STOP-THE-LINE treatment with RED-proven real-path tests (never auto-deferred).
- **Dependency + tooling modernization** — all majors to latest (Hardhat 3, TypeScript 7, Vitest 5, ESLint 10, chai 6, better-sqlite3 13, …); replace `ts-node`; add a formatter; drop `--legacy-peer-deps`; clear all prod `npm audit` vulns (baseline: 11 prod, 1 critical / 67 total).
- **Test-suite quality** — rewrite tests that mock the mechanism under test into real-path tests; prune dead/duplicate tests.
- **CI hardening** — gates fail on lint error, format drift, prod-dep vuln, type error, and a coverage floor on money paths (buy / exit / anti-rug / nonce). Zero baseline, no allowlists.
- **Dashboard, scripts, contracts tooling, repo hygiene** — same audit + cleanup; untrack `.DS_Store`/`.idea`, remove stale root files, fix `package.json` metadata.
- **Docs** — current architecture / module map + README for a fast cold start.
- **ETH checker redeploy** — after Hardhat 3: hardened `HoneypotChecker` (18-REVIEW-FIX + latest OpenZeppelin) rehearsed on Sepolia, deployed to ETH mainnet at a new address, Etherscan-verified + re-audited, then validated read-only via `eth_call` before the bot config switches to it (HONEY-13/14).
- **Re-proven live** — fork rehearsal + one small real-capital buy→monitor→sell on ETH mainnet after the restructure and checker switch, before the bot goes back on.

**Milestone constraints:**
- Bot stays **off** (no live trading) until the milestone closes.
- `ENABLED_CHAINS=eth` unchanged. BSC/Base/Arb rollout (HONEY-04 / ANTIRUG-15) deferred to the next milestone, built on the cleaned codebase + Hardhat 3.
- `HoneypotChecker.sol` source changes are limited to the OpenZeppelin bump and any confirmed audit finding; the ETH redeploy follows the high-stakes-ops protocol (testnet rehearsal first, step-by-step verify, address checks).
- Trading behavior is preserved by default; any behavior change is an explicit, logged operator decision.

<details>
<summary>v6.17 milestone goals (shipped — archived)</summary>

**Goal:** Make the bot safe to run with real money on live mainnet by rebuilding the broken pre-buy safety stack, adding anti-rug runtime monitoring, validating exit-engine behavior on live data, hardening the going-live path, and closing v6.16 tech debt.

Delivered ETH-first across phases 17–21 (+ 21.1/21.2/21.3). The pre-buy safety
stack was rebuilt as an on-chain checker (Option D), the V2/V3 sell-sim footguns
were deleted, anti-rug runtime monitoring shipped, the full buy→monitor→exit
lifecycle was hardened against calm-gas non-inclusion / nonce collisions /
event-loop freeze / failed-exit position loss, and the 6 deferred v6.16
verification items closed with real-mainnet artifacts. Multi-chain deploy
(HONEY-04) + V3 allowlist (ANTIRUG-15) deferred to the next milestone.

</details>

## Requirements

### Validated (v7.0, in progress)

- ✓ AUDIT-01..06 — full audit: findings register, bug-class sweep, thresholds inventory, operator decision cards (Phase 22); every candidate triaged on the real path (52 confirmed with committed RED tests, 8 already fixed, 1 kept open as unreproduced by operator ruling, 0 NOT-A-BUG; all 44 confirmed S0/S1 acknowledged in TRIAGE-REVIEW-01) and the commit taxonomy enforced in CI (Phase 23) — Phases 22–23
- ✓ CHAR-01..06 — behavior locked before the restructure: real-path harness, golden-master decision-trace recordings (21 scenarios, known bugs tagged `SUSPECT(<id>)`), env-matrix snapshots, boot/resume/arm ordering and signing census (23 sites, floor 23), migration goldens on the real migrations, source-text tests converted; test-only, `src/` unchanged — Phase 23
- ✓ CAP-01..18 — capital-safety fixes: every confirmed S0/S1 finding fixed with a RED-then-GREEN real-path test or escalated to the operator, none deferred automatically (landed buys never recorded failed, no `minOut = 0` buys, atomic dedup, bounded/priority nonce lock, single WS owner with re-arm, write-ahead pending-buy row, single-instance lock) — Phase 24 (entry added at the Phase 25 transition; PROJECT.md was not evolved at the Phase 24 close)
- ✓ CLEAN-01..05, HYG-01..02, HH-01, DEPS-01..04, DEPS-06 — LF line endings and one Prettier `fmt:` commit; audited dead code and both import cycles removed; env loaded once as the first import; contracts in their own `contracts/` package on Hardhat 2 (byte-identical bytecode and Ignition record); runtime dependencies at latest with 0 prod vulns, one ethers, no `--legacy-peer-deps`; better-sqlite3 13 proven on a DB copy; Node 26.15.0. Behavior changes: the planned honeypot-alert fix plus 7 operator-approved review fixes (OD-77, OD-78), no decision-trace recording changed — Phase 25 (Linux `npm ci` is confirmed at the ship-time CI run)
- ✓ TOOL-01..07, CI-04 — the bot, scripts, tests and audit tools are ES modules Node 26 runs directly through its built-in type stripping (ts-node removed, no wrapper process); Vitest 5 with every test file kept (2,709 tests, 158 recordings equal); one `nodenext` root tsconfig type-checks `src/`, `test/` and `scripts/` with TypeScript 7 as the blocking gate and a TypeScript 6 alias for lint and compiler-API tools; ESLint 10 `strictTypeChecked` configured and report-only; CI on Node 26 only, every action pinned to a commit SHA, a read-only token, and blocking `check:pins`, `typecheck` and `check:smoke` steps; one Ctrl+C proven to stop the bot cleanly under direct Node in Git Bash and PowerShell. Behavior change: one operator-ruled review fix (OD-79: the bot's alerts and refusals name the node.exe start command), no trading decision or recording changed — Phase 26 (the first GitHub Linux CI run is confirmed at ship)
- ✓ STRUCT-01..06, QUAL-04..05 — `src/` is 13 domains with `src/utils/` and `src/bot.ts` gone (entry point `src/app/main.ts`); no file over 400 code lines and no function over 120, both blocking in CI; 39 dependency-cruiser rules at severity error; explicit `init()` with no import side effects; one zod 4.6.7 config module is the only reader of `process.env`; poll loops cannot overlap and a registry owns every timer; helpers that use a wallet or sell lock take a lock token, so an unlocked call does not compile (the three MEV strategies' signing helpers rest on the signing census instead, D-42). Money-path functions were broken up under real-path pins (OD-12). Behavior changes, each operator-ruled: OD-63 (a malformed setting refuses the boot), OD-80, AUD-API-012 and the findings cards of D-44 to D-62, among them two buy-gate refusals (a proxy that can rewrite its implementation slot, an EIP-7702 delegated account). Final gate 3,332/3,332, 152 recordings equal, operator fork run 65 passed and 1 skipped — Phase 27 (the Linux CI run is confirmed at ship time)
- ✓ QUAL-01..03, QUAL-06..07, TOOL-08, TEST-06..10 — ESLint `strictTypeChecked` at 0 errors and 0 warnings over `src/`, `test/`, `scripts/` and `dashboard/src` (1,056 files), with no inline disable in `src/`; all 75 floating or misused promise sites fixed; every contract read is typed and its raw answer checked, so a malformed answer counts as a failed read (a buy is refused, a sell keeps its retries; the one behavior change, OD-20); `noUncheckedIndexedAccess` on; type coverage at least 99% per folder; a lefthook pre-commit check. The tests that faked the mechanism they claimed to prove run on the real path, and a gate bans such fakes in all four suites; six property-test rules, a mutation baseline for six money-math modules, and branch-coverage floors (buy 99, exit 99, anti-rug 98, nonce 100, submission 99) block in CI. Final gate 3,364/3,364, 152 recordings equal, operator fork run 54/54. The operator accepted two criteria as they are: one lint exception for abitype's deprecated `ParseAbi`, and the commit check not tried from WebStorm — Phase 28 (the Linux CI run is confirmed at ship time)

### Validated (v6.17)

68/70 v6.17 requirements shipped (ETH-first) and archived in [milestones/v6.17-REQUIREMENTS.md](milestones/v6.17-REQUIREMENTS.md). HONEY-04 + ANTIRUG-15 (multi-chain) carried forward.

- ✓ DEBT-01..06 — tech-debt cleanup + CI baseline (disproved stale v6.16 `.todo`/TS counts) + 9-phase retroactive Nyquist — v6.17
- ✓ HONEY-01..03, 05..12 — on-chain `HoneypotChecker.sol` (V2+V3, ETH-deployed) + fail-closed discriminated-union result + multi-amount tax probe + bytecode scan; broken sell-sims deleted — v6.17
- ✓ ANTIRUG-01..14, 16 — single-listener-per-chain anti-rug WS monitoring with multi-signal AND-chain, circuit breaker, 7-day dry-run, reconnect/backfill — v6.17
- ✓ OPS-LIVE-01..13 — `src/preflight.ts` fail-fast + SQLite-persisted multi-stage kill-switch + CLI wrappers + versioned runbook — v6.17
- ✓ EXIT-LIVE-01..11 — 6 deferred v6.16 items closed with real-mainnet artifacts; dotted `op`-field log taxonomy; real-launch fork fixtures + `ALLOW_REAL_MAINNET` gate — v6.17
- ✓ STOP-THE-LINE-01..06 (incl. 04-A/B/C/D, 05-A/B/C/D) — V3 tax-gate + Flashbots reconciliation; calm-gas sell+buy inclusion; bot-wide nonce authority; failed-exit position protection — v6.17 (phases 21.1/21.2/21.3)

### Validated (v6.16)

All 48 v1 requirements shipped and archived in [milestones/v6.16-REQUIREMENTS.md](milestones/v6.16-REQUIREMENTS.md).

- ✓ FIX-01..09 — bug fixes & hardening (race conditions, graceful shutdown, env validation, Telegram whitelist, Flashbots retry correctness) — v6.16
- ✓ ETH6-01..04 — ethers v6 migration with BigInt arithmetic — v6.16
- ✓ DB-01..04 — SQLite WAL storage with full audit trail and per-trade P&L (receipt-decoded amount_out) — v6.16
- ✓ INFRA-01..03 — structured pino logging, singleton providers, centralized ABIs — v6.16
- ✓ CHAIN-01..05 — multi-chain registry across ETH/BSC/Base/Arbitrum with per-chain MEV (CHAIN-05 shipped as fixed budgets; fully-dynamic deferred) — v6.16
- ✓ V3-01..04 — Uniswap V3 detection, liquidity wait, SwapRouter02/QuoterV2 — v6.16
- ✓ RISK-01..05 — portfolio risk gate (position size, daily loss, max open, cooldown, exposure) — v6.16
- ✓ EXIT-01..04 — unified exit engine with trailing stops, partial sells, volatility adaptation, age-weighted urgency — v6.16
- ✓ MON-01, DASH-01..04 — health endpoint, dashboard positions / trades / risk / controls — v6.16
- ✓ TEST-01..05 — unit, integration, and mainnet-fork test coverage — v6.16

### Active (v7.0 — Full Audit & Modernization)

_Scoped requirements with REQ-IDs live in [REQUIREMENTS.md](REQUIREMENTS.md)._

- [ ] All confirmed bugs fixed; capital-safety findings RED-proven on the real path
- [ ] All dependencies + tooling at latest majors; zero prod `npm audit` vulns; no `--legacy-peer-deps` (runtime deps, 0 prod vulns and no `--legacy-peer-deps` done in Phase 25; Vitest 5, TypeScript 7, ESLint 10 and native ESM done in Phase 26; Hardhat 3 and the Flashbots replacement still ahead)
- [ ] Strict CI gates (types done in Phase 26; lint, format, type coverage, the fake ban and the money-path coverage floors done in Phase 28; the dependency audit gate still ahead)
- [ ] Dashboard, scripts, contracts tooling, and repo hygiene cleaned
- [ ] Hardened ETH `HoneypotChecker` redeployed (Sepolia rehearsal → mainnet → verify → re-audit → read-only validation → config switch)
- [ ] Architecture doc + README current
- [ ] Live ETH mainnet roundtrip re-proven post-restructure

### Future

<!-- Deferred to a future milestone, not abandoned. -->

- **HONEY-04 multi-chain checker deploy** — deploy `HoneypotChecker.sol` on BSC/Base/Arbitrum (plan 18-08; contractual re-audit when it ships). Deferred past v7.0 so it lands on the cleaned codebase + Hardhat 3. (The ETH-redeploy portion moved into v7.0 as HONEY-13/14.)
- **ANTIRUG-15** — resolve BSC/Base/Arb V3 anti-rug allowlists (ETH already resolved). Tied to HONEY-04.

- **CHAIN-05 dynamic capital allocation** — fully-dynamic opportunity-quality-weighted allocation (fixed per-chain budgets shipped in v6.16; completes CHAIN-05)
- **DETECT-01 mempool / block-0 sniping** — upgrade from block-mode to mempool pending-liquidity monitoring

### Out of Scope

<!-- Explicit boundaries. Reasoning retained to prevent re-adding. -->

- Mobile app — web dashboard is mobile-responsive; Telegram provides mobile alerts
- Centralized exchange integration — DEX-only sniper; CEX is a different product
- Copy trading / social trading — always behind the leader; sniping edge is speed
- Arbitrage between DEXes — different architecture; competes with professional MEV searchers
- Limit orders / manual trading — bot is fully automated; competes with DEX aggregators
- AI/ML token scoring (v1) — noisy training data; rule-based heuristics more reliable at this stage
- Multi-wallet support — use separate bot instances; simpler key management
- Presale / fair-launch sniping — every launchpad has different contract ABIs; maintenance nightmare

## Context

v6.17 shipped 2026-05-29 after 45 days (2026-04-14 → 2026-05-29), ETH-first.
491 commits; ~170 code files changed (+45,384 / −661 in src/test/scripts), the
rest generated artifacts (contract builds, Ignition deployments, lockfiles) and
planning docs (~69,500 lines). Test suite: 759 unit + 216 integration + mainnet-
fork suites green; tsc clean ×3. GitHub Actions CI runs test:unit and
test:integration; fork tests excluded (require RPC access).

The bot is **live-proven on Ethereum mainnet** — a real-capital roundtrip on the
prod wallet closed the 6 deferred v6.16 verification items (capital cost ≈ $1,
wallet flat, no stranded state). DB schema is at `PRAGMA user_version = 18` (live database upgraded 2026-12-08).
Shipped config is `ENABLED_CHAINS=eth`; BSC/Base/Arbitrum are wired but
fail-closed (refuse to boot without a deployed `HoneypotChecker` address) pending
HONEY-04. Entry point since Phase 27: `src/app/main.ts` (takes the single-instance lock, then runs the explicit inits and
the orchestrator); start it with Node 26's `node.exe` by full path on `src/app/main.ts`, never `npm start` for real
runs. The chain listeners and the Telegram alpha listener live in `src/detection/`. `npm run preflight` is the read-only
cold-start readiness check (there is no dry-run boot mode). Storage is SQLite
(WAL); dashboard is served from the bot process via Express.

_v6.16 reference: shipped 2026-04-14 after 26 days; 379 files, +87,015 / −71 across 395 commits; 343/343 tests._

### Known Tech Debt (v6.17 close)

- **HONEY-04 / ANTIRUG-15** — BSC/Base/Arb multi-chain deploy + V3 allowlists deferred to next milestone (fail-closed; contractual re-audit when 18-08 ships).
- ETH `HoneypotChecker` (`0x8243dBeA…13eD`) runs pre-18-REVIEW-FIX bytecode (immutable; hardening reaches chains via 18-08's fresh deploy).
- V3 exit has no public-mempool fallback (fail-loud, position kept held+monitored, anti-rug still fires) — V2-only guaranteed public exit.
- V3 snipe handler inlines arm logic instead of the shared `armPositionMonitoring` helper (behavior-equivalent; drift risk).
- Two RESERVED-but-unimplemented coinbase-bribe knobs (`MEV_SELL_/MEV_BUY_COINBASE_BRIBE_ENABLED`).
- Phase 20 WR-01/WR-02 (CORS scheme-blind / 500-not-403) — non-blocking, local-only default; Telegram listener WR-09 allow-all default to tighten later.
- Phase 17 VALIDATION `nyquist_compliant: partial` (within-phase inline-doc validations on 02/09); optional `/gsd-validate-phase 17` for strict closure.
- No standalone `21-VERIFICATION.md` (substance via VERIFICATION-EVIDENCE + VALIDATION + SECURITY).
- See `milestones/v6.17-MILESTONE-AUDIT.md` for the full reconciliation.

## Constraints

- **Tech stack**: TypeScript, Node.js 26 (26.15.0 in `.nvmrc`, run by absolute path, never switched machine-wide), ethers v6.17, Hardhat 2 for contracts in its own `contracts/` package, Express + React (Vite + Tailwind) for dashboard
- **Storage**: SQLite with WAL mode — local only, no cloud database
- **MEV Protection**: Flashbots on ETH; bloXroute / private RPCs on BSC; passthrough on Base/Arbitrum
- **Security**: Private keys via environment variables; all required env vars validated at startup with clear error messages
- **Backwards compatibility**: v6.16 is a from-scratch replacement of the pre-existing single-chain bot — no legacy compatibility required

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Migrate ethers v5 → v6 | v5 is EOL, v6 uses native BigInt, ecosystem moving forward | ✓ Good (Phase 02) |
| SQLite over JSON storage | Need atomic writes, concurrency control, and query capability | ✓ Good (Phase 03) |
| Multi-chain from day one | ETH, BSC, Base, Arbitrum all targeted — build the abstraction early | ✓ Good (Phase 04) |
| Full Uniswap V3 support | Concentrated liquidity is where volume is going — not just detection | ✓ Good (Phase 05) |
| DB-backed risk management | 5-rule canSnipe gate replaces in-memory capital tracking | ✓ Good (Phase 06) |
| Unified exit engine | Single 5s poll loop per position replaces 6 legacy monitors | ✓ Good (Phase 07) |
| Web dashboard over CLI | Need real-time position visibility beyond Telegram alerts | ✓ Good (Phase 08-12) |
| Fix bugs before extending | Don't build multi-chain on broken foundations | ✓ Good (Phase 01) |
| ethers v6 as standalone atomic phase | Touches every file; must complete in one wave | ✓ Good (Phase 02) |
| SQLite + code quality bundled | Structured logging / singleton providers are preconditions for multi-chain | ✓ Good (Phase 03) |
| Discriminated-union DexConfig (V2/V3) | Compile-time narrowing removes runtime guards | ✓ Good (Phase 05) |
| Receipt decoder wired into every sell path | Eliminates `amount_out: null` that broke P&L visibility | ✓ Good (Phase 14) |
| Chain-scoped dedup (AND chain = ?) | Per-chain isolation; legacy single-chain wrappers retired as hazards | ✓ Good (Phase 15) |
| API response as source of truth for dashboard types | Align interface to server, not the reverse | ✓ Good (Phase 16) |
| Gap-closure phases (10-16) over milestone-delay | Ship the audit fixes atomically rather than pushing v6.16 | ✓ Good |
| Both Flashbots + private RPCs | Different chains have different MEV protection options | ✓ Good (Phase 04) |
| Dynamic capital allocation | Smarter than fixed per-chain budgets — allocate on opportunity quality | ⚠️ Revisit (fixed budgets shipped; dynamic deferred to next milestone) |
| On-chain `HoneypotChecker.sol` (Option D) over vacuous-pass / `getAmountsOut` / `eth_simulateV1` | Owner-mandated defense-in-depth; only a real round-trip exercises the token's `_transfer` hook | ✓ Good (Phase 18) |
| Discriminated-union `HoneypotResult` with fail-closed `unknown` | Make a vacuous-pass regression unrepresentable in the type system | ✓ Good (Phase 18) |
| Single-listener-per-chain anti-rug WS (not per-position) | Avoids WS subscription-cap leaks at scale | ✓ Good (Phase 19) |
| Bot-wide per-wallet `withNonceLock` authority (composes with re-fetch-`latest`; not ethers `NonceManager`) | Eliminates the nonce-collision/double-spend class across every signing path | ✓ Good (Phase 21.2; INT-NONCE-SELL gap on the private-sell site fixed at close) |
| Snipes stay PRIVATE — no auto public-mempool fallback for genuine snipe buys | Public exposure forfeits the front-run/sandwich protection the snipe uses Flashbots for | ✓ Good (Phase 21.3; explicit operator deliberate path is the manual escape) |
| D-EVIDENCE-BAR — fork pass never closes a deferred item | Real money needs a resolvable on-chain artifact, not a green fork test | ✓ Good (Phase 21; 6/6 items closed with live artifacts) |
| Quality gates (deep code-review + fork rehearsal) over green-suite trust | The unit suite repeatedly masked capital-safety bugs by mocking the mechanism under test | ✓ Good (caught CR/S-1/INT-NONCE across 21.1/21.2/21.3 + audit) |
| Ship v6.17 ETH-first; defer multi-chain deploy | Get real money safe on ETH now; BSC/Base/Arb fail-closed until HONEY-04 | ✓ Good (operator decision 2026-05-29) |
| v7.0 is audit + cleanup only; multi-chain deferred again | Don't mix a mainnet contract deploy with a deep refactor; HONEY-04 lands on the cleaned codebase + Hardhat 3 | — Pending (operator decision 2026-11-06) |
| Bot stays off for all of v7.0 | Frees deep money-path refactors; a fork rehearsal + live roundtrip is the re-entry gate | — Pending (operator decision 2026-11-06) |
| Deep restructure over targeted splits | 2,000+ line files and a `utils/` grab-bag are the main source of sloppiness; characterization tests lock behavior first | — Pending (operator decision 2026-11-06) |
| All dependencies to latest majors | Five months cold, 11 prod vulns; modernize once instead of piecemeal; research verifies compatibility | — Pending (operator decision 2026-11-06) |
| Audit covers design, not just correctness; behavior changes are explicit operator decisions | Fresh-eyes review should question thresholds and race windows, but trading behavior must never change silently inside a refactor | — Pending (operator decision 2026-11-06) |
| Version as v7.0 (major) | Restructure + toolchain overhaul marks a new generation of the codebase | — Pending (operator decision 2026-11-06) |
| Pull the ETH checker redeploy into v7.0 (BSC/Base/Arb stay deferred) | Closes the pre-hardening-bytecode debt and makes "all latest" literal (OZ bump); read-only `eth_call` validation decouples checker risk from the final live roundtrip | — Pending (operator decision 2026-11-06) |
| Convert the bot to ESM; contracts in their own package | Node type stripping needs `.ts` specifiers anyway (one codemod, before the restructure); isolating contracts keeps Hardhat 3's ESM requirement from coupling to the bot | — Pending (operator decision 2026-11-06) |
| TS 7 for `tsc` + TS 6 alias for typescript-eslint | TS 7.0 has no compiler API until 7.1; typescript-eslint peer `<6.1` (issue #12518); collapse when supported | — Pending (research-verified 2026-11-06) |
| Replace `@flashbots/ethers-provider-bundle` with an in-repo relay client | Unmaintained, sole cause of `--legacy-peer-deps`, loads a second ethers copy under ESM; late isolated money-path step with fork + live re-proof | — Pending (operator decision 2026-11-06) |
| Real-path test harness: real ethers and real migrations against an in-process fake JSON-RPC node (real loopback HTTP/WS for child processes), fixed clock; only logger, notifier, broadcaster, relay HTTP and clock may be mocked | Mocking the mechanism under test let money-path bugs pass; the fake node fails any unknown method, read or URL, so a test cannot pass vacuously | ✓ Good (Phase 23; realpath 70 files 344/344; mock-list gate in CI) |
| Golden-master decision-trace recordings lock current behavior; any commit that changes a recording must be a `behavior:` commit citing an existing `AUD-`/`OD-` ID, and CI fails if a committed recording went uncompared in a run | Makes refactor/lint/fmt/deps commits provably behavior-neutral and every behavior change traceable to a decision; known bugs are tagged `SUSPECT`, never locked in as `KEEP` | ✓ Good (Phase 23; `check:commits` + `check:recordings-compared` in CI) |
| Standing AC-37 gate: no test reads a named `src/` or `scripts/` file | Source-text tests break or go silently stale when the restructure moves files; tests find modules by exported symbol instead | ✓ Good (Phase 23; unit-suite AST gate, 3 dashboard tests allow-listed) |
| Successor seals over `.planning/audit/` (SEAL-23 points back to the untouched Phase 22 SEAL.json; a sealed record is never edited) | Keeps the register tamper-evident while later phases extend it | ✓ Good (Phase 23; SEAL VALID at 912b915) |
| No deliberate (manual) buy until Phase 24 fixes AUD-BUY-001 and AUD-ANTIRUG-025 | Triage proved the running bot does not monitor a manual buy until a restart (S0), and that restart drops the anti-rug subscription (S1), so the old "restart after a manual buy" rule no longer protects the position | — In force (operator ruling TRIAGE-REVIEW-01-D1, 2026-11-12; supersedes ESC-BUY-01) |
| Node 26 is the only runtime (26.15.0), run by absolute path; nvm never switches Node machine-wide | One runtime for bot, scripts and CI; a machine-wide `nvm use` broke another project | ✓ Good (Phase 25, OD-13, D-10) |
| Move contracts to their own package on Hardhat 2 first, as a pure relocation; Hardhat 3 later | Separates the move from the toolchain change, so byte-identical bytecode and Ignition record prove the move | ✓ Good (Phase 25, HH-01; 18/18 bytecode equal, 10/10 Ignition files equal) |
| Accept 7 review-found behavior fixes in the "one behavior fix" phase | Each was approved on a card after a failing test, with no recording or money-path change; the goal wording was amended instead of deferring real fixes | ✓ Accepted (operator, Phase 25 UAT; OD-77, OD-78) |
| Run the bot as native ES modules under Node 26's type stripping, started with Node 26's `node.exe` on `src/main.ts`; `npm start` is not used for real runs | Under npm in Git Bash the prompt came back before the bot had exited (26-13 Ctrl+C proof), so closing the window could end the bot mid-shutdown; nothing sits between the console and the bot | ✓ Good (Phase 26, D-06, D-07; the bot's own alerts and refusals aligned by OD-79) |
| TypeScript 7 is the blocking type check; a TypeScript 6 alias stays for ESLint and the compiler-API tools | TS 7's native compiler has no compiler API that typescript-eslint and the audit tools can load yet | ✓ Good (Phase 26, D-15, TOOL-F1) |
| Every CI action is pinned to a commit SHA with its tag in a comment, and the token is read-only; the pin gate refuses any other `uses` form | A moved tag cannot run new code in CI; the gate was hardened after review to refuse flow-mapping and quoted-key forms too | ✓ Good (Phase 26, CI-04, AC-52, 26-REVIEW WR-01) |
| Break up money-path functions only under real-path pins, an await count per commit, and lock tokens held by the type system where the lock is used | OD-12: a changed await or a signing call outside the lock is how this code breaks | ⚠️ Mostly good (Phase 27; one break-up, 598e07af, still lost a line that the pins, the judge and the gate all missed and only the code review found) |
| Undo the timed-out-send fixes and give them to Phase 29 with the lender/takeover findings | Three reviews of that work each found more; the code goes back to known behavior and gets its own plan and fork run | — Pending (Phase 27, D-62; AUD-TX-070 to 073, 075, 076, fix before any live start) |
| Read contracts through one typed helper that also checks the raw answer; a bad answer is a failed read | A cast only claims a type; a hostile token or a wrong node answer could put any value into the money math | ✓ Good (Phase 28, OD-20; the code review found one wrong width, PancakeSwap V3 `slot0`, fixed before the fork run) |
| Ban fakes of bot modules, ethers and Flashbots in every suite, and set branch floors per money-path area from the rewritten tests | Suites that faked the mechanism had passed capital-safety bugs before | ✓ Good (Phase 28, OD-23, D-18, D-25; 389 operator-approved unreachable branches; the rewrite itself uncovered new bugs, now with Phase 29) |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-23 after Phase 28*
