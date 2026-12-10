---
phase: 25-behavior-neutral-cleanup-dependencies
verified: 2026-12-10T16:50:00Z
status: human_needed
score: 9/10 must-haves verified
covered_files: [".dependency-cruiser.cjs",".gitattributes",".github/workflows/test.yml",".nvmrc",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-01-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-01-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-02-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-02-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-03-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-03-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-04-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-04-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-05-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-05-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-06-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-06-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-07-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-07-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-08-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-08-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-09-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-09-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-10-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-10-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-11-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-11-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-12-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-12-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-13-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-13-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-14-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-14-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-15-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-15-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-16-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-16-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-17-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-17-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-18-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-18-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-19-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-19-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-20-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-20-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-21-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-21-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-22-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-22-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-23-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-23-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-24-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-24-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-25-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-25-SUMMARY.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-PLAN.md",".planning/phases/25-behavior-neutral-cleanup-dependencies/25-26-SUMMARY.md","contracts/hardhat.config.ts","contracts/package.json","knip.json","package.json","scripts/lib/nodeFloor.ts","src/bot.ts","src/env/loadEnv.ts","src/newTokenAlert.ts","test/fork/helpers/hardhatChildEnv.ts","test/fork/helpers/realMainnetGate.ts"]
covered_digest: "v4:sha256:7818768dce02fc8d295aef8343f8f9bf4ad232d794bc665eddf397d24bb29b51"
behavior_unverified: 0
overrides_applied: 1
overrides:
  - must_have: "Every step is provably behavior-neutral except one cited fix: the honeypot alert text"
    reason: "7 further behavior(25-review) commits (env loader reporting and pinning, reorg re-arm alert reason, malformed dashboard apiKey 4xx, New-Token alert after the safety bank), each approved on cards OD-77 and OD-78 (D-13, D-14) after a failing test; no recording or money-path change. Operator accepted in 25-UAT.md test 1; ROADMAP goal, success criterion 1 and SPEC AC-18, AC-50, AC-55 amended to match."
    accepted_by: "operator"
    accepted_at: "2026-12-10T16:53:44Z"
human_verification:
  - test: "Goal-wording deviation: accept or reject the 7 extra behavior commits (OD-77, OD-78)"
    expected: "The operator states that the phase goal and ROADMAP success criterion 1 ('Every step is provably behavior-neutral except one cited fix') are satisfied with the 7 card-cited behavior(25-review) commits listed under Truth 4, and the ROADMAP and SPEC wording is amended to say so (or an overrides entry is added)"
    why_human: "The original goal text, SPEC AC-18, AC-50 and AC-55 say there is exactly one behavior: commit. Eight exist. Each of the seven extra ones is operator-approved (D-13, D-14) and preceded by a failing test, but only the operator can decide that this satisfies the goal. The ROADMAP and SPEC text was never amended."
  - test: "Linux CI on Node 26 after the push (AC-40 CI half, AC-47 CI half)"
    expected: "All jobs in .github/workflows/test.yml are green: setup-node reads .nvmrc (26.15.0), `npm ci` exits 0 with no legacy-peer flag in root, contracts/ and dashboard/, and the full suite passes"
    why_human: "Nothing has been pushed. A Linux run exists only after the push. Locally both passed on Windows (W4 gate, Node 26.15.0)."
  - test: "Re-run the two network-dependent dependency checks once"
    expected: "`npm audit --omit=dev` at the repo root prints 0 vulnerabilities (no audit-level setting, no ignore list), and `npm outdated --omit=dev` lists only @flashbots/ethers-provider-bundle's known OD-2 exception (nothing else)"
    why_human: "The verifier ran offline. `npm audit` and `npm outdated` need the registry, so AC-43 and AC-44 rest on the recorded runs in 25-23-SUMMARY.md, 25-26-SUMMARY.md and 25-DEPS-LATEST.json (resolved 2026-12-10T01:17Z). A newer release since then would not show in the record."
  - test: "Judgment-tier prohibitions P4, P8, P10, P11 (unverified-prohibition, human review recommended)"
    expected: "P4: no Hardhat or Ignition command ran against a real network; P8: alert wording claims no more than the gate verdict; P10: Node was never switched machine-wide; P11: no real .env value is in .env.example"
    why_human: "These are judgment-tier, so the verifier's reading is non-authoritative. Verifier read: P8 holds (src/newTokenAlert.ts uses only passed/failed/unknown plus the method); P10 holds in the repo (no `nvm use` instruction anywhere in src, scripts, package.json or .github; the machine-wide default cannot be seen from the repo); P11 no secret-shaped value found by pattern in .env.example (the real .env was not read, by rule); P4 rests on 25-SECURITY.md and the fork-run record, with no Hardhat command in the repo targeting a real network."
---

# Phase 25: Behavior-Neutral Cleanup & Dependencies Verification Report

**Phase Goal:** The codebase is normalized, formatted, and de-junked, with dead code and import cycles removed. Contracts tooling lives in its own package on Hardhat 2. Every runtime dependency is at latest, with zero production vulnerabilities and a clean install that does not need `--legacy-peer-deps`. Every step is provably behavior-neutral except one cited fix: the honeypot alert text.
**Verified:** 2026-12-10T16:50:00Z
**Status:** human_needed
**Re-verification:** No, initial verification

Branch `phase-25-behavior-neutral-cleanup-dependencies`, 269 commits over merge base c479c493. Node 26.15.0 by absolute path. No server booted, no `.env` or `data/` read, no network.

## Verdict in one paragraph

Every structural and mechanical claim of the goal holds in the code: LF pinned, one `fmt:` commit, dead code and both cycles gone, one env loader, the contracts package on Hardhat 2 with a byte-identical Ignition record and bytecode, runtime dependencies at the recorded latest, `.npmrc` gone, `uuid` gone, one ethers, better-sqlite3 13 proven on a DB copy, Node 26 everywhere. The one clause that is not literally true is "behavior-neutral except one cited fix". There are eight `behavior` commits, not one. The extra seven are operator-approved and card-cited, but the goal text was never amended, so the operator must accept that deviation. Two items cannot be seen from this machine (Linux CI, live `npm audit`). No truth failed. That makes the status `human_needed`, not `gaps_found`.

## Goal Achievement

### Observable Truths

Source of truths: ROADMAP Phase 25 success criteria 1-5 (criterion 6 only records that the first fork run moved to Phase 24), the goal sentence, and SPEC R13 (Node 26).

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | `.gitattributes` + renormalize land in their own commit, then exactly one `fmt:` commit registered in `.git-blame-ignore-revs`, excluding `contracts/`, `.planning/`, `ignition/deployments/`, fork fixtures, recordings, lockfiles | VERIFIED | `.gitattributes` has `* text=auto eol=lf`, the intel rule, and `contracts/ignition/deployments/** -text`. Commit 6cb4be82 changes only `.gitattributes` (renormalize found nothing; `git diff --ignore-cr-at-eol` is the same 3 lines). `git ls-files --eol`: 3071 `i/lf`, 3 `i/none` (empty `.gitkeep`), 0 CRLF. One `fmt:` commit (20a90da8), SHA listed in `.git-blame-ignore-revs`, ancestor order 6cb4be82 -> 20a90da8 checked. The fmt commit touches 651 files, none under the excluded paths and no JSON or lockfile. I parsed old and new versions of all 650 `.ts/.tsx/.cjs` files in it: 617 have an identical syntax tree apart from parentheses, commas and quote style; the other 33 are 31 dashboard `.tsx` files (Tailwind class reordering, covered by 25-UI-REVIEW.md) and 2 `test/unit/dashboard` tests whose class-order assertions were made order-independent. `npm run format:check` passes. |
| 2 | Every cleanup and `deps:` commit has zero decision-trace diff | VERIFIED | `git log main..HEAD -- test/realpath/recordings` is empty: no recording changed in the whole phase, not even in a `behavior` commit. `npm run check:commits` re-run: RESULT PASS, 0 violations. Recorded: W4 gate `check-recordings-compared` 158/158 (25-26), final railed suite 476 files, 2689 passed, 0 failed (phase-close facts). `npm run check:census` re-run: 17 signing sites, floor 17, 0 problems; baseline 27 minus the 10 sites of the two deleted scripts (named in `gate/W1-GATE-RESULT.json`). tsc for `tsconfig.json` exits 0 (re-run). |
| 3 | The CLEAN-05 `behavior:` commit cites its decision ID and New-Token alerts report the real honeypot verdict | VERIFIED | Commit 46011787 `behavior(25-19)` cites OD-76 (D-04/D-05/D-06) and `Fixes: AUD-BUY-009`. `isHoneypot = false` appears nowhere in `src/`. `src/newTokenAlert.ts` maps verdict to `passed`/`failed`/`unknown` plus `evidence.method` and nothing stronger (P8 reading). The V2 and V3 handlers in `src/bot.ts` pass the gating `honeypotResult` to `buildV2NewTokenAlert` / `buildV3NewTokenAlert`. Re-run: `test/unit/newTokenAlert.test.ts` (34 tests, all verdict paths for V2 and V3), `test/realpath/triage/AUD-BUY-009.test.ts` and `newTokenAlertAfterSafety.test.ts`: 4 passed. AUD-BUY-009 status `fixed`. Card OD-76 exists, status decided. |
| 4 | **Goal clause: "every step is provably behavior-neutral except one cited fix"** | PASSED (override): operator accepted in 25-UAT.md test 1, 2026-12-10; wording amended (was UNCERTAIN, WARNING) | There are 8 `behavior` commits, not 1. See "Behavior changes beyond CLEAN-05" below. All 7 extra ones are operator-approved on cards OD-77 and OD-78 and each followed a failing test, and `check:commits` passes. But the goal text, ROADMAP criterion 1, SPEC AC-18, AC-50 and AC-55 still say one, and none of them was amended. |
| 5 | Dead code gone; knip, cycle check at zero; env loads once as first import; junk untracked and swept; protected files untouched | VERIFIED | Absent on disk and in git: `raceTelemetry.ts` and its test, `gasManager.ts`, `pairDiscovery.ts`, `addLiquidity.ts`, `deploySepoliaTest.ts`, root `hardhat.config.ts`, `ignition/`, `artifacts/`, `cache/`, `typechain-types/`, `cookies.txt`, `.bot-state.json.bak`, `.npmrc`. `npm run knip` re-run exit 0 (one config hint only; `knip.json` has entry points and `project` globs, no `ignore` entries, so P2 holds). `npm run check:cycles` re-run: "no dependency violations found (125 modules, 454 dependencies)", rule `no-circular` with `tsPreCompilationDeps: true`. `npm run check:vi-mock`: 0 violations. Env: `dotenv.config` is called only in `src/env/loadEnv.ts` (once-only Symbol guard, `quiet: true`, VITEST skip); `src/main.ts` line 30 and every env-reading script import `env/load` or `env/loadLegacyLogOrder` first; `test/unit/env/entryEnvFirst.test.ts` (6) and `loadEnv.test.ts` (5) pass. `.DS_Store` and `.idea/` are not tracked and are ignored. The two stale files are in `crypto-snipe-bot-backups/2026-12-08-hyg01/` with matching hashes (25-HYG01-SWEEP.json); no `.claude/worktrees` exist. |
| 6 | Contracts package on Hardhat 2; Ignition record hash-matches; bytecode identical; fork suite passes with new paths; manifest correct | VERIFIED | `contracts/package.json` (Hardhat 2.26.0) + own lockfile; `npm ls hardhat` at the root is empty; root manifest has no hardhat, nomicfoundation, typechain, chai or mocha entry; no `src/` file imports `contracts/`. Ignition: the 10 record files have identical git blob SHAs at `main:ignition/deployments/` and `HEAD:contracts/ignition/deployments/`, are stored LF and `-text`, and the working-tree bytes equal the blobs. All 18 Solidity files moved as R100 renames; blobs of `FakeToken`, `HoneypotChecker`, `Honeypot`, `RugPull` equal main. 25-HH01-EVIDENCE.json: 18/18 contracts have equal pre/post bytecode and deployedBytecode, 10/10 Ignition files equal the SAFE-01 manifest. AUD-TESTI-017: `buildHardhatChildEnv` drops `PRIVATE_KEY`, `DEPLOY_PRIVATE_KEY`, `ALCHEMY_URL`; `contracts/hardhat.config.ts` skips dotenv under the rails and has no `ALCHEMY_URL` fallback; `hardhatChildEnv.test.ts` and `dotenvSrcSkip.test.ts` pass (20). Fork harness: `test/fork/setup.ts` spawns Hardhat with cwd `contracts/`; every fork test reads `contracts/artifacts/...`; `backup-state.ts` and `tempRepo.ts` use `contracts/ignition/deployments`; no reference to a root `artifacts/` or `ignition/` remains. Operator fork run 4 and run 5: 19/19 files, 65 passed, 1 labelled skip, verdict untouched (25-OPERATOR-RUNS.json, recorded, not re-run). Manifest: no `main`, `engines.node >=26.15.0`, `packageManager npm@11.21.3` (= the npm that ships on this Node), `.nvmrc` 26.15.0, `@types/express` in devDependencies; `test/unit/manifest.test.ts` passes. |
| 7 | Runtime deps at latest, audit 0, `uuid` replaced, one ethers | VERIFIED (audit and "latest" on recorded evidence, see human item 3) | Lock inspected: ws 8.23.2, axios 1.22.0, express 5.3.0, ethers 6.17.0, better-sqlite3 13.2.0, helmet 9.0.0, dotenv 18.0.10, pino 10.4.0; `uuid` is in no manifest, lock entry or import. `npm ls ethers` re-run: one ethers 6.17.0, Flashbots deduped to it, exit 0, no "invalid". `overrides` has `@flashbots/ethers-provider-bundle -> ethers` and `ws`, each with its reason in commits 980427ba and ac79bd60. Majors land alone: dotenv 18 (e1b5a7b9), helmet 9 (cea738a7, headers byte-identical before/after), better-sqlite3 13 (5fd187c8). No `audit-level` or ignore list anywhere (P7). `25-DEPS-LATEST.json` and the 25-26 phase-end record: `npm audit --omit=dev` 0, `npm outdated --omit=dev` empty. |
| 8 | `npm ci` works without `--legacy-peer-deps` on Windows **and Linux** | UNCERTAIN (WARNING, Linux half cannot be seen yet) | `.npmrc` deleted; no `legacy-peer` string in `.github/`, `package.json`; all four setup-node steps use `node-version-file: '.nvmrc'`. Windows `npm ci` in root, contracts/ and dashboard/ recorded in 25-25 and 25-26. Linux CI has not run (nothing pushed). Routed to human verification. |
| 9 | better-sqlite3 13 opens a copy of the production DB with migrations, WAL and kill-switch state intact; live DB never touched | VERIFIED | `25-DEPS06-EVIDENCE.json`: copy from the operator's `backup:state` (D-08); probe under 12.8.0 and 13.2.0 byte-identical: `user_version` 18, `journal_mode` wal, `pause_state` row paused=0, `chain_stop` empty; R9 migration check passes on both; `LIVE-DB-UNCHANGED` run at the operator's request. Lock holds better-sqlite3 13.2.0; commit 5fd187c8 is an ancestor of the Node 26 switch 1bfb61e2. Note: the kill-switch value compared is the unpaused default, so the equality is real but not a strong test of a non-default state. |
| 10 | Node 26 is the runtime (SPEC R13, OD-13) | VERIFIED locally | `.nvmrc` 26.15.0 (operator chose it over 26.14.0, D-10), `engines >=26.15.0`; `scripts/lib/nodeFloor.ts` refuses below Node 26 and is used by every script; no `22.16`/ABI-127 string in `src/`, `scripts/`, `package.json`, `.github/`; `nodeFloor` and `dbUpgradeNodeFloor` tests pass. ROADMAP lines 411, 499, 507 and REQUIREMENTS CI-04 read "Node 26 only (OD-13 ruled)"; card OD-13 decided; STATE.md run notes name `C:/Users/jackc/AppData/Local/nvm/v26.15.0` by absolute path. `npm -v` 11.21.3 on that Node. |

**Score:** 9/10 truths verified (truth 4 by operator override, 2026-12-10), 1 UNCERTAIN (truth 8: Linux CI), 0 failed, 0 behavior-unverified.

### Behavior changes beyond CLEAN-05 (truth 4)

Facts from `git log` and the cards, no change found that is not on this list:

| Commit | Card / ruling | What changes at runtime | Failing test first |
|--------|---------------|-------------------------|--------------------|
| 46011787 (25-19) | OD-76, D-04..D-06 | CLEAN-05: the one planned fix. Alert line `Honeypot check: passed (<method>)`; skip log carries `honeypot {verdict, method}` | 33293c63 |
| e0fcecbc | OD-77, D-13 (WR-01) | env loader writes one stderr line when `.env` is missing or unreadable | 4033ee5b |
| 348cd65c | OD-77, D-13 (WR-30) | env loader writes one stderr line with the count of keys `.env` supplied; the dotenv 17 stdout banner stays gone | 4e5e6f39 |
| c4751dad | OD-77, D-13 (IN-01) | loader pins dotenv encoding, debug and fast options (shell `DOTENV_*` cannot change a load) | in review-fix record |
| dc14566d | OD-77, D-13 (IN-02) | shell-wins check is an own-property check, not `in` | 2afdb016 |
| c58e696e | OD-78, D-14 (IN-07) | the reorg re-arm "NOT re-armed" alert in `src/exitEngine.ts` states the real failure reason | 13030b6e |
| 35f94ccd | OD-78, D-14 (PRE-A1) | `src/api/middleware/auth.ts`: a malformed dashboard `apiKey` gets a 4xx, not a 500 | in review-fix record |
| 167685ef | OD-78, D-14 (PRE-A2) | V2 and V3 New-Token alerts are sent only after the safety bank passes (moved below the skip return in both handlers); on the passing path order is unchanged | 33141c1e |

What I checked on these: each is isolated in its own commit with the card ID in the subject; no recording changed in any of them (the whole range has no recording diff); the PRE-A2 diff only moves the `sendCtxAlert` call below the bank's skip `return`, with no buy, skip or sizing condition touched; the alert-only change cannot reach a signing path. `check:commits` passes. A review-phase commit that touches `src/` without the `behavior` prefix (`fix(25-review)`: PRE-D4 exports `wsReconnectDelayMs`, IN-08 drops an unreachable `null` arm, plus comment and test edits) was read and has no runtime effect.

**Judgment.** The literal goal clause is not satisfied: it says one behavior change, and there are eight. The seven extra ones were found by the phase-close code review and approved by the operator on decision cards, each after a failing test, with no money-path or recording impact. That is a documented, authorized deviation, not an accident, but neither the ROADMAP goal nor SPEC AC-18/AC-50/AC-55 was updated, so the contract as written is not met. The operator has to accept it (and ideally amend the wording). This is not auto-satisfied by the approvals. If the operator accepts, the entry to add to this file's frontmatter is:

```yaml
overrides:
  - must_have: "Every step is provably behavior-neutral except one cited fix: the honeypot alert text"
    reason: "7 further behavior(25-review) commits (env loader reporting and pinning, reorg re-arm alert reason, malformed dashboard apiKey 4xx, New-Token alert after the safety bank), each approved on cards OD-77 and OD-78 (D-13, D-14) after a failing test; no recording or money-path change"
    accepted_by: "<operator>"
    accepted_at: "<ISO timestamp>"
```

### Deferred Items

Items outside this phase's contract, owned by later phases (not gaps).

| # | Item | Addressed In | Evidence |
|---|------|-------------|----------|
| 1 | `LOG_LEVEL` from `.env` honored (second half of CLEAN-04) | Phase 29 | ROADMAP line 565 and 578, SPEC out of scope, D-53 |
| 2 | Flashbots library replaced (DEPS-05) | Phase 29 | REQUIREMENTS DEPS-05 Pending |
| 3 | `@types/node` still 22 (IN-33) | Phase 26 | deferred-items.md |
| 4 | AUD-TESTI-019/-022/-023 fork assertion quality | Phase 28 | findings `owner_phase` 28 |
| 5 | AUD-CONTRACTS-007, AR-25-01 contracts transitive versions | Phase 30 | 25-SECURITY.md accepted risk |
| 6 | AUD-DB-047, AUD-ANTIRUG-045/046 | Phase 29 | findings registered this phase |

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/env/loadEnv.ts`, `load.ts`, `loadLegacyLogOrder.ts` | one once-only env loader | VERIFIED | substantive, wired as first import in 10 entry points, tests pass |
| `src/newTokenAlert.ts` | pure alert builders from the gating result | VERIFIED | used by both handlers in `src/bot.ts` |
| `contracts/` package | Hardhat 2, record, sources, fixtures | VERIFIED | see truth 6 |
| `knip.json`, `.dependency-cruiser.cjs`, `.prettierrc.json`, `.prettierignore` | tooling configs | VERIFIED | scripts `knip`, `check:cycles`, `format`, `format:check` run and exit 0 |
| `scripts/lib/nodeFloor.ts` | one Node floor | VERIFIED | imported by the scripts before other imports |
| `.nvmrc`, `package.json` | Node 26.15.0, engines, packageManager | VERIFIED | |
| `.env.example` | every read key, default and description | VERIFIED | 347 lines, includes `ETH_FORK_RPC_URL` and `NODE_ENV`; `envExampleReadSync.test.ts` passes (8) |
| `scripts/check-empty-files.sh` | staged-blob check | VERIFIED | `checkEmptyFiles.test.ts` passes |
| `25-HH01-EVIDENCE.json`, `25-DEPS06-EVIDENCE.json`, `25-OPERATOR-RUNS.json`, `gate/W1..W4-GATE-RESULT.json` | proof records | VERIFIED | read and cross-checked against git and the lock |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| entry points | `src/env/load*.ts` | first import | WIRED | `entryEnvFirst.test.ts` scans the AST |
| `src/bot.ts` V2/V3 handlers | `src/newTokenAlert.ts` | `buildV2/V3NewTokenAlert({ honeypot: honeypotResult })` | WIRED | after the safety bank (PRE-A2) |
| `test/fork/setup.ts` | `contracts/` Hardhat | spawn with cwd `contracts/` and `buildHardhatChildEnv` | WIRED | |
| fork tests | `contracts/artifacts/...` | artifact paths | WIRED | 6 files |
| `scripts/backup-state.ts`, `tempRepo.ts` | `contracts/ignition/deployments` | record path | WIRED | |
| `.github/workflows/test.yml` | `.nvmrc` | `node-version-file` | WIRED | 4 jobs; Linux run pending |
| `package.json` overrides | one ethers / one ws | `$ethers`, `$ws` | WIRED | `npm ls ethers` clean |

### Data-Flow Trace (Level 4)

Only the alert text renders dynamic data. `honeypotResult` comes from the honeypot gate call earlier in both handlers (the gate returns early on any verdict but `safe`) and flows through `buildV2/V3NewTokenAlert` into `sendCtxAlert`. The skip log field `honeypot {verdict, method}` is read from the same object. Status: FLOWING. The dashboard has no data-flow change (format only).

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| knip zero | `npm run knip` | exit 0 (1 config hint) | PASS |
| no cycles | `npm run check:cycles` | no violations, 125 modules | PASS |
| format | `npm run format:check` | all files formatted | PASS |
| commit taxonomy | `npm run check:commits` | PASS, 0 violations | PASS |
| census | `npm run check:census` | 17 sites, floor 17, 0 problems | PASS |
| vi.mock paths | `npm run check:vi-mock` | 0 violations | PASS |
| register | `check.ts --stage triage` | PASS fail=0 | PASS |
| types | `tsc --noEmit -p tsconfig.json` | exit 0 | PASS |
| one ethers | `npm ls ethers` | one 6.17.0 | PASS |
| no root hardhat | `npm ls hardhat` | empty | PASS |
| phase unit tests | 10 unit files (alert, loader, entry-first, manifest, nodeFloor, envExample, emptyFiles, forkGuards, hardhat child env, dotenv rails) | 104 passed | PASS |
| CLEAN-05 real path | `AUD-BUY-009`, `newTokenAlertAfterSafety` (realpath) | 4 passed | PASS |

I did not run the full suite (recorded: 476 files, 2689 passed, run vpu-20261210T160923-14492-10e681) and did not run the fork suite (operator-only, needs `ETH_FORK_RPC_URL`).

### Probe Execution

SKIPPED: no probe scripts declared by the plans; `scripts/*/tests/probe-*.sh` does not exist in this repo.

### Requirements Coverage

All 13 phase IDs appear in at least one plan's `requirements:` frontmatter and in REQUIREMENTS.md; the traceability table maps exactly these 13 to Phase 25 (DEPS-05 is Phase 29, not orphaned here).

| Requirement | Source Plans | Status | Evidence |
|-------------|--------------|--------|----------|
| CLEAN-01 | 25-01, 25-08, 25-12, 25-13, 25-26 | SATISFIED | truth 1 |
| CLEAN-02 | 25-14, 25-20, 25-21, 25-26 | SATISFIED | truth 5 |
| CLEAN-03 | 25-17, 25-18, 25-21, 25-26 | SATISFIED | truth 5, cycle check 0 |
| CLEAN-04 | 25-02, 25-11, 25-13, 25-15, 25-16, 25-21, 25-26 | SATISFIED for the env-first half; the `LOG_LEVEL` half is Phase 29 | REQUIREMENTS.md line 67 is ticked `[x]` and still says `LOG_LEVEL` "is honored"; the traceability row correctly splits it. The tick over-claims (warning, documentation only) |
| CLEAN-05 | 25-19, 25-21, 25-26 | SATISFIED | truth 3 |
| HYG-01 | 25-02, 25-03, 25-04, 25-07, 25-08, 25-26 | SATISFIED | truth 5 |
| HYG-02 | 25-20, 25-24, 25-25, 25-26 | SATISFIED | truth 6 |
| HH-01 | 25-05, 25-06, 25-08, 25-09, 25-10, 25-13, 25-26 | SATISFIED | truth 6 |
| DEPS-01 | 25-23, 25-26 | SATISFIED on recorded evidence | truth 7, human item 3 |
| DEPS-02 | 25-22, 25-23, 25-26 | SATISFIED on recorded evidence | truth 7 |
| DEPS-03 | 25-25, 25-26 | SATISFIED on Windows; Linux half pending | truth 8 |
| DEPS-04 | 25-10, 25-13, 25-20, 25-24, 25-26 | SATISFIED | truth 6 |
| DEPS-06 | 25-22, 25-26 | SATISFIED | truth 9 |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| 693 files changed by the phase | - | `TBD`, `FIXME`, `XXX` markers | none found | clean |
| `knip.json` | - | knip hint "remove redundant pattern `src/main.ts` from entry" | Info | exit 0, cosmetic |
| `test/unit/dashboard/pauseBanner.test.ts`, `displayComponents.test.ts` | - | class assertions loosened to order-independent in the `fmt:` commit | Info | forced by Tailwind sorting; same class set asserted |
| `.planning/audit/findings/AUD-TESTI-021.json` | - | marked `fixed` while one V3 honeypot fork test is a labelled skip citing the same ID for Phase 28 | Warning | AC-28 allows a skip that states its reason; the register entry slightly over-states |
| `.planning/REQUIREMENTS.md` | 67 | CLEAN-04 ticked complete while `LOG_LEVEL` is open (Phase 29) | Warning | traceability wording only |
| `25-DEPS06-EVIDENCE.json` | - | kill-switch compared at its default value (not paused, no chain stops) | Info | equality real, power of the test modest |
| deferred-items.md | - | `capture-baselines.ts:724` still names the legacy-peer reason; unused test locals; `red-proof-conversions.ts` stale strings | Info | recorded, Phase 26/29 |

### Human Verification Required

1. **Accept or reject the goal-wording deviation (truth 4).** Seven `behavior(25-review)` commits, listed above, were added beyond the one planned CLEAN-05 fix. Test: read the table and decide. Expected: you state that the goal is satisfied with them, and the ROADMAP goal and SPEC AC-18/AC-50/AC-55 wording is updated (or the `overrides` entry above is added). Why human: only the operator can accept a change to the contract.
2. **Linux CI after the push (truth 8).** Expected: all jobs green on Node 26.15.0 with plain `npm ci`. Why human: nothing is pushed yet.
3. **One live `npm audit --omit=dev` and `npm outdated --omit=dev`.** Expected: 0 vulnerabilities; only the OD-2 exception outdated. Why human: this verifier ran offline.
4. **Judgment-tier prohibitions P4, P8, P10, P11** carry a non-authoritative verifier reading and the flag `unverified-prohibition, human review recommended` (details in frontmatter). None is a recorded violation.

### Gaps Summary

No truth failed and no artifact is missing, stubbed or unwired. What is open:

- **Contract wording (truth 4).** The goal says one behavior change; eight exist. Seven were authorized by the operator after the phase-close review. Decision needed: accept as is, or amend the ROADMAP and SPEC text so the contract matches what shipped.
- **Observable only after push (truth 8) and with network (audit).** Not failures.
- **Accepted risk AR-25-01** (contracts/ transitive versions, owner Phase 30 via AUD-CONTRACTS-007) is recorded and accepted by the operator, so it is not a gap.
- Two documentation warnings (CLEAN-04 tick, AUD-TESTI-021 register wording) are worth fixing when the wording above is amended.

---

_Verified: 2026-12-10T16:50:00Z_
_Verifier: Claude (gsd-verifier)_
