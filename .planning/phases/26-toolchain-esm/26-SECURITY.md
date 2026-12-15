---
phase: "26"
slug: "toolchain-esm"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-15"
---

# Phase 26 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| npm registry → lockfile | Dev-tool installs (D-18 versions only) | Package code; runtime entries must not move |
| Test process → railed child | `spawnRailedChild` starts every test child with the SAFE-02 rails preload | Inert sentinel env, temp `DB_PATH`; no real `.env`, `data/`, keys or network |
| Import → script side effects | Importing a script or entry point must run nothing | `recover-sell-ladys.ts` signs a mainnet sell if run |
| Process lock → bot load | Under ES modules imports are hoisted; the bot must load after the lock | Nonce authority, database, wallet |
| Test harness → ethers copies | Bot code loads the ESM ethers build, the Flashbots library the CommonJS one | Relay and RPC requests must hit fakes |
| Operator console → bot | Ctrl+C stop path and documented start command | Graceful shutdown of open positions |
| GitHub Actions → repository | Third-party actions and the job token | Workflow code, token scope |
| Operator shell → fork run | Archive RPC URL for the fork suite | Private RPC endpoint |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-26-01 | Tampering | runtime packages moved by a regenerated lockfile | high | mitigate | Lockfile changed in place; non-dev lockfile entries (162) and `dependencies` equal 9bc382f3 at HEAD (26-01, 26-09, 26-15, 26-16) | closed |
| T-26-SC | Tampering | npm installs | high | mitigate | Only the D-18 versions, exact pins (`package.json` devDependencies checked at HEAD); `npm audit --omit=dev` 0 (26-09, 26-16) | closed |
| T-26-02 | Elevation of privilege | `scripts/recover-sell-ladys.ts` signs a mainnet sell on import | critical | mitigate | Guarded first in its own commit (ac6f5d87); ends `if (import.meta.main) runCli();`; never run, imported or loaded outside the railed smoke child | closed |
| T-26-03 | Denial of service | the shutdown move breaks the graceful stop | high | mitigate | `src/twoStageShutdown.ts` identical to 154e85a8 `src/bot.ts` lines 6673-6820 (148 lines); `twoStageSigint.test.ts` changed only import paths, two type annotations (D-17 item 2) and one stale comment; passes in W2 | closed |
| T-26-04 | Elevation of privilege | running the deploy script would use DEPLOY_PRIVATE_KEY | high | mitigate | Type-checked only in 26-03; 26-12 ran it once as a railed child with no chain argument: usage line, exit 1 at line 68, before DEPLOY_PRIVATE_KEY or any spawn; no deploy | closed |
| T-26-05 | Tampering | a child started with a flag that loads code beside the rails | high | mitigate | `CODE_LOADING_FLAG_RE` in `test/rails/spawnRailedChild.ts` refuses -r, --require, --import, --loader, --experimental[-_]loader and the config-file flags for every caller; `npx` refused; NODE_OPTIONS rails preload applied last | closed |
| T-26-06 | Repudiation | a type fix that hides a money-path bug a test should show | medium | mitigate | D-12 corrections in their own commits (29d355ef, 553a3ece, 23c32c21); every corrected test passed with the production input; no finding and no `behavior:` commit in the phase | closed |
| T-26-07 | Information disclosure | a Telegram mock that stops matching loads the real client in tests | high | mitigate | `src/telegramListener.ts`, `test/realpath/harness/setup.ts` and `test/unit/telegramListener.test.ts` changed in one commit (5264840f); rail ledger showed no Telegram call in W2 or the fork run | closed |
| T-26-08 | Tampering | the full suite runs beside live `data/` | high | mitigate | `gate/wave-gate.sh` wraps the suite in `verify-prod-untouched.ts --require-ledger`; W1 and W2 verdict `untouched` | closed |
| T-26-09 | Tampering | stateful modules evaluated before the process lock once imports are hoisted | high | mitigate | `src/main.ts` loads the bot only by `await import('./bot.ts')` inside `startBot`, after `runMain` takes the lock; no static import of the bot; `mainEntry.test.ts` checks the order (W2) | closed |
| T-26-10 | Tampering | `npx ts-node` in a doc downloads a package from the registry after removal | medium | mitigate | No `npx ts-node` in README, docs, scripts, src or package.json except the contracts deploy command (D-14), which runs inside `contracts/` with its own ts-node | closed |
| T-26-11 | Tampering | a second nonce authority from a module loaded twice | critical | mitigate | `registerSingleton` keyed by `realpathSync.native`; `duplicateLoadProbe.ts` proves refusal under ESM for casing, junction and `?query` re-imports, and the boot graph registers six names once each (26-10, W2) | closed |
| T-26-12 | Information disclosure | a test request reaching a real relay through the unhooked ethers copy | high | mitigate | `installSeams` requires distinct ESM/CommonJS `FetchRequest` classes, checks the Flashbots library uses the CommonJS copy, hooks and verifies both; mock gate refuses any realpath ethers alias in both Vitest configs; rails deny non-loopback | closed |
| T-26-13 | Elevation of privilege | the smoke imports recover-sell-ladys.ts and the bot | critical | mitigate | `scripts/import-smoke.ts` runs each entry through `spawnRailedChild` with inert env and a temp `DB_PATH`; the probe counts listen/connect and fails on any; recover-sell-ladys smoke line `listen=0 connect=0 databases=0 rails=full` | closed |
| T-26-14 | Elevation of privilege | checks that start src/main.ts, src/bot.ts or the deploy script | high | mitigate | 26-12: Node-24 floor check with VITEST=true in an empty temp folder; `src/bot.ts`, the deploy script and `hardhat compile` only as railed children; no chain argument passed | closed |
| T-26-15 | Denial of service | the prompt returns while the bot is mid-shutdown and the window is closed | high | mitigate | Ctrl+C proof 2026-12-15: npm fails D-06 in Git Bash; direct node passes in Git Bash and PowerShell; D-07 applied: every doc starts the bot with `node.exe` by full path and says not to use `npm start` for real runs | closed |
| T-26-16 | Tampering | a moved action tag runs new code in CI | high | mitigate | All 12 `uses:` lines pinned to a 40-character SHA with its tag; `npm run check:pins` PASS and a blocking CI step; `test/unit/ci/actionPins.test.ts` | closed |
| T-26-17 | Elevation of privilege | CI token scope | medium | mitigate | Top-level `permissions: contents: read`; only `detect-contract-changes` adds `pull-requests: read`, with its reason in the workflow | closed |
| T-26-18 | Information disclosure | the fork RPC URL in output or records | high | mitigate | Hidden prompt in both shells, `--redact-fork-url`; 26-16 SUMMARY records counts only; the orchestrator did not read the ledger's network entries | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

Register source: the `<threat_model>` blocks of 26-01 to 26-16 (26-06 and 26-14 declare no new threat); T-26-SC appears in 26-01 and 26-09 and is one threat. No SUMMARY raised a threat flag. Verification depth: ASVS level 1 (evidence checked in the tree at HEAD by the orchestrator, 2026-12-15); the secure-phase short-circuit applied (register authored at plan time, threats_open 0), so no auditor was spawned.

---

## Accepted Risks Log

No accepted risks.

Known and owned elsewhere, not a Phase 26 threat: the dev-only `cross-spawn` critical in the full `npm audit` (outside D-18; Phase 31 owns audit gates), and the Linux CI checks recorded as Deferred follow-ups in STATE's Phase 26 ship gate.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-15 | 19 | 19 | 0 | orchestrator (secure-phase, ASVS L1 short-circuit) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
