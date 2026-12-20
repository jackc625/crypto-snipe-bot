---
phase: "27"
slug: "domain-restructure-runtime-seams"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-20"
---

# Phase 27 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.
> Source: the 106 threat rows of the 35 PLAN.md threat models, verified by one gsd-security-auditor (opus) on 2026-12-20 at `b00a8678`, read-only.
> Evidence line numbers are as of that commit. The code review fixes that landed afterwards (D-50 to D-62) were reviewed separately (27-REVIEW-FIX.md). The second W4R gate (W4R2-GATE-RESULT.json) re-ran the census, the judge, the dependency rules and the full suite on the final code.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Shell and `.env` → settings | Only `src/config/` reads `process.env` in `src/` | secrets, RPC URLs, risk limits |
| Command line → deliberate buy | Strict parse before the lock | token, amount |
| Process start → bot state | Process lock first, then logger, database, risk, exit, API | lock file, DB handle |
| Bot → live database | Guarded open in `initDb`; preflight reads a probe copy | trades, positions |
| Bot code → wallet signing | Nonce lock, signer list, signing census | signed transactions |
| Exit code → per-token sell lock | `SellLockHeld` token | sell runs |
| Snipe path → public mempool | Dependency rules `snipe-no-public-buy-leg`, `snipe-no-passthrough` | buy transactions |
| Bot → RPC nodes, relays, WebSocket | Time bounds and chain-truth checks | transactions, blocks, receipts |
| Token bytecode → buy gate | Refuses proxies and delegated accounts not proven safe | contract code |
| Dashboard HTTP/WebSocket → controls | Session auth | sell and pause commands |
| Git history → gate scripts | Untrusted text, argument arrays | commit subjects and diffs |
| npm registry → runtime | Exact zod 4.6.7 pin | packages |
| Test and fork runs → production data and mainnet | Rails, verify-prod-untouched wrapper, mainnet gate | none (blocked) |

---

## Threat Register

Evidence abbreviations: **W4R** = `W4R-GATE-RESULT.json` (GATE_FAIL=0 at `abf54431`); **Judge** = `check-restructure-commit --phase 27`; **Census** = signing census, 17 sites (15 locked, 2 unlocked script sites, 0 unknown); **Pins** = the 27-24 real-path characterization tests.

| Threat ID (plan) | Category | Severity | Disposition | Mitigation / evidence | Status |
|-----------|----------|----------|-------------|------------|--------|
| T-27-01 (01) | Tampering | high | mitigate | sha256 of OD-12, 63, 80..85 recomputed and matched; text verbatim in 27-CONTEXT | closed |
| T-27-02 (01) | Tampering | medium | mitigate | `lib.ts:95`, `check.ts:944`; all phase closure records name a single-parent commit with a `Fixes:` line | closed |
| T-27-03 (02) | Tampering | high | mitigate | `check-deps.ts` main(): zero or under 100 modules exits 2, any violation exits 1; `check-sizes.ts:276` | closed |
| T-27-04 (02) | Tampering | medium | mitigate | AST rule in `check-sizes.ts`; fixture output in 27-02-SUMMARY | closed |
| T-27-05 (03) | Tampering | high | mitigate | judgeMove/judgeSplit/judgeBreakUp/judgeInvariant in `check-restructure-commit.ts`; Judge | closed |
| T-27-06 (03) | Tampering | high | mitigate | `move-module.ts` resolver, comments out of scope, dry run; Judge re-checks moves | closed |
| T-27-07 (03) | Injection | medium | mitigate | argument arrays, size-delimited reads, JSON-quoted subject in `check-restructure-commit.ts` | closed |
| T-27-08 (04) | Elevation | high | mitigate | Approval D-27; `snipe-no-public-buy-leg` rule; demo in 27-14-SUMMARY | closed |
| T-27-09 (04) | Elevation | high | mitigate | `signing-census-signers.json` (D-23, D-36); census outside-set check | closed |
| T-27-10 (05) | Tampering | high | mitigate | `src/utils`, `bot.ts`, `main.ts`, `exitEngine.ts` gone; Judge | closed |
| T-27-11 (05) | Tampering | high | mitigate | census and realpath-mock gate name the new paths; W4R | closed |
| T-27-12 (06) | Tampering | high | mitigate | `chainStop.ts:33`; ordering/identity 7/7 in W4R; Census | closed |
| T-27-13 (06) | Tampering | medium | mitigate | `check:vi-mock` blocking in CI; W4R | closed |
| T-27-14 (07) | Tampering | high | mitigate | `connection.ts:144-168`; schema version 18 at `dbSchema.ts:34`; Judge | closed |
| T-27-15 (07) | Tampering | high | mitigate | envMatrix in W4R; env recordings changed only by 27-17 behavior commits | closed |
| T-27-16 (08) | Tampering | critical | mitigate | `nonceAuthority.ts` holds state, lock function and singleton | closed |
| T-27-17 (08) | Elevation | critical | mitigate | Census; exceptions file unchanged in the phase | closed |
| T-27-18 (09) | Info disclosure | high | mitigate | `wave-gate.sh` runs the suite under the wrapper; W1 railed-suite step exit 0 | closed |
| T-27-19 (10) | Tampering | critical | mitigate | no `export let` in `src/`; identity and ordering tests in W4R | closed |
| T-27-20 (10) | Elevation | high | mitigate | `fragment-exit-engine` rule; no outside import of the sell or monitor pieces | closed |
| T-27-21 (11) | Tampering | high | mitigate | `dispatch.ts` shim, setter and reader together; `eventState.ts:73`; W2, W4R | closed |
| T-27-22 (11) | Tampering | high | mitigate | preflightCli and preflightKeys tests in W4R | closed |
| T-27-23 (12) | Elevation | critical | mitigate | two `snipe-no-*` rules; `check:deps` 0 violations | closed |
| T-27-24 (12) | DoS | high | mitigate | wsReconnect, chainRestart, wsOwner tests in W4R; Judge | closed |
| T-27-25 (13) | Tampering | critical | mitigate | `main.ts` lock before start, inits after; mainEntry cases 1-6 | closed |
| T-27-26 (13) | Tampering | high | mitigate | no `src/main.ts` start command in `.github`, `docs` or `package.json` | closed |
| T-27-27 (14) | Tampering | high | mitigate | every rule severity error; CI step with no continue-on-error; 0 violations | closed |
| T-27-28 (14) | Elevation | critical | mitigate | census outside-signer-set check; `r-sign-signer-internals` rule | closed |
| T-27-29 (15) | Info disclosure | high | mitigate | `errors.ts:17-23`; `reportInput` unset; schemaParity tests | closed |
| T-27-30 (15) | Tampering | high | mitigate | schemaParity `:184-226`; envMatrix | closed |
| T-27-SC (15) | Tampering | high | mitigate | zod `4.6.7` exact (D-07); lockfile integrity; the only lockfile commit is `0c41886b` | closed |
| T-27-31 (16) | Tampering | high | mitigate | `envRead.ts` reads per call; readTiming tests | closed |
| T-27-32 (16) | Tampering | medium | mitigate | envBan scripts rule over SCHEMA_ENTRIES | closed |
| T-27-33 (17) | Info disclosure | high | mitigate | fixed refusal text; preflightKeys asserts neither URL appears | closed |
| T-27-34 (17) | Tampering | high | mitigate | Found OPEN by the audit (`scripts/audit-honeypot-checker.ts:25` read ETH_RPC_URL directly). Fixed under the operator's "Fix all 7" ruling (D-50..D-55): test `01c60097` names any direct read by file and line, fix `d5c24046` uses `resolveEthRpcUrl()` | closed |
| T-27-35 (17) | Tampering | high | mitigate | only 3 commits changed recordings, all `behavior(27-17)` citing OD-63; taxonomy step in W4R | closed |
| T-27-36 (18) | Tampering | high | mitigate | `connection.ts:121-126` inside `initDb` | closed |
| T-27-37 (18) | Repudiation | medium | mitigate | initGuards compares lines and exit flush | closed |
| T-27-38 (18) | Tampering | high | mitigate | `initDb` called only by `main.ts`; preflight runner reads a probe copy | closed |
| T-27-39 (19) | Tampering | high | mitigate | `loadEnv.ts` once-only mark; readTiming, entryEnvFirst | closed |
| T-27-40 (19) | Tampering | critical | mitigate | lock then inits in `main.ts`; mainEntry case 4 | closed |
| T-27-41 (19) | Tampering | high | mitigate | `connection.ts:33,180`; initGuards | closed |
| T-27-42 (20) | DoS | high | mitigate | drain → disposeAll → closeDb in `shutdown.ts`; shutdownTimers test. Sell half accepted (D-49), see below | closed |
| T-27-43 (20) | DoS | high | mitigate | `timers.ts` backstop excluded by name; `twoStageShutdown.ts:106` | closed |
| T-27-44 (20) | Tampering | medium | mitigate | `timers.ts` reads `globalThis` per call | closed |
| T-27-45 (21) | DoS | high | mitigate | `periodicChecks.ts:56,87`; never-answering cases in periodicChecks.test | closed |
| T-27-46 (21) | DoS | medium | mitigate | `positions.ts:129-136`; `server.ts:194-218` | closed |
| T-27-47 (21) | Info | low | accept | D-22, bound at `positions.ts:28`; see accepted risks | closed |
| T-27-48 (22) | Info disclosure | high | mitigate | same wrapper; W3 railed-suite step exit 0 | closed |
| T-27-49 (23) | Elevation | high | mitigate | tokens made only at `nonceAuthority.ts:471` and `exitManager.ts:95,128` | closed |
| T-27-50 (23) | Elevation | high | mitigate | lockTokens hand-off case and `@ts-expect-error` lines; typecheck covers `test` | closed |
| T-27-51 (24) | Tampering | high | mitigate | `check:realpath-mocks` blocking in CI; W4R | closed |
| T-27-71 (24) | Tampering | high | mitigate | 23 AC16 lines equal approval commit `bfbc8ecc`, all with pins | closed |
| T-27-52 (25) | Tampering | high | mitigate | 49 schema SQL literals compared before/after, 0 differences; version 18; golden migrations | closed |
| T-27-53 (25) | Tampering | high | mitigate | ordering/boot.test.ts 7/7 | closed |
| T-27-54 (26) | DoS | high | mitigate | wsOwner 10/10, wsReconnectBackfill 9/9 | closed |
| T-27-55 (26) | Elevation | high | mitigate | four fenced `.steps` modules; none signs (D-42); Judge; Census | closed |
| T-27-56 (27) | Tampering | critical | mitigate | break-up trailers; Judge await count; Pins | closed |
| T-27-57 (27) | Elevation | critical | mitigate | lock-using helpers take `NonceLockHeld` (D-42): signReplacement, lendToTaker, armWaits, yieldIfCannotLand, stepAsideOrEnd | closed |
| T-27-58 (28) | Tampering | high | mitigate | three strategy pin files; fork run 65 passed, 1 skipped, 0 failed | closed |
| T-27-59 (28) | Elevation | critical | mitigate | D-42: strategy signing helpers take no token; their lock is proven by the census (blocking in CI), not the compiler. Residual accepted below | closed |
| T-27-60 (29) | Tampering | critical | mitigate | 9 `fullSellLocked` break-up trailers; Judge; Pins | closed |
| T-27-61 (29) | Elevation | critical | mitigate | every `fullSell.steps*` export takes `SellLockHeld` except the finality factory | closed |
| T-27-62 (30) | Tampering | critical | mitigate | `floorFor` and `refuse` in the fallback steps; V2 and V3 pins | closed |
| T-27-63 (30) | Elevation | critical | mitigate | every `partialSell.steps*` export takes `SellLockHeld` except the finality factory | closed |
| T-27-64 (31) | Tampering | high | mitigate | pins of decideExitAttempt, recordAttemptFromChain, pollExitStrategy; Judge | closed |
| T-27-65 (32) | Elevation | critical | mitigate | reachable rule targets `deliberateBuy.steps.publicleg.ts`; demo in 27-32-SUMMARY | closed |
| T-27-66 (32) | Elevation | critical | mitigate | `privateLegUnderLock` and `signPublicLeg` take `NonceLockHeld`; Census; Judge | closed |
| T-27-67 (33) | Tampering | medium | mitigate | CI size steps blocking; sizes 0 over; format:check in W4R | closed |
| T-27-68 (34) | Tampering | medium | mitigate | each fix: failing-test commit, then the fix citing its card; closure records valid | closed |
| T-27-69 (35) | Tampering | high | transfer | `realMainnetGate.ts` unchanged; operator runs the fork suite; 0 non-loopback connections | closed |
| T-27-70 (35) | Info disclosure | medium | mitigate | hidden URL prompt and `--redact-fork-url`; no provider key in tracked files | closed |
| T-27-SC (01-14, 16-35; 34 rows) | Tampering | high | accept | No package installed: the only lockfile commit is 27-15's; 27-02 and 27-13 changed only `scripts` in `package.json` | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-27-01 | T-27-SC (34 plans) | No package was installed in those plans | plan threat models (accept) | 2026-12-15 |
| AR-27-02 | T-27-47 | Dashboard broadcast valuation ignores price impact; display only (D-22) | operator, D-22 | 2026-12-15 |
| AR-27-03 | T-27-42 (sell half) | In-flight sells are not drained at shutdown; Phase 29 review item | operator, D-49 | 2026-12-18 |
| AR-27-04 | T-27-59 residual | The three MEV strategies' signing helpers are held to the lock by the census in CI, not by the compiler (D-42) | operator, D-42 | 2026-12-17 |
| AR-27-05 | T-27-69 | The fork run's safety rests on the existing rails and the operator (transfer) | plan threat model (transfer) | 2026-12-15 |

Related findings owned by Phase 29, marked "fix before any live start" where the register says so: AUD-BUY-069, AUD-TX-070 to AUD-TX-073 (timed-out sends, undone by D-62), AUD-TX-075, AUD-TX-076, and the hypotheses H1 to H3 (deferred-items.md).

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-20 | 106 | 105 | 1 (T-27-34) | gsd-security-auditor (opus), at `b00a8678` |
| 2026-12-20 | 106 | 106 | 0 | orchestrator: T-27-34 closed by `01c60097` + `d5c24046` (operator ruling D-50..D-55) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-20
