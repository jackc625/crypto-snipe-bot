---
phase: "28"
slug: "lint-zero-real-path-test-quality"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-23"
---

# Phase 28 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.
> Source: the 80 threat rows of the 56 PLAN.md threat models, verified by one gsd-security-auditor (opus) on 2026-12-23 at `2115e6fc`, read-only. The code is `dafff142`.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| RPC node and contract answers → money math | Untrusted; every read is typed and its raw answer checked in `src/infra/contractRead.ts` | amounts, decimals, prices, honeypot results |
| Token revert data → verdicts, logs and alerts | The attacker can shape it | revert strings and bytes |
| Provider events → anti-rug handlers | Block and log events drive rug evaluation | blocks, logs |
| Lint and typing edits → signing and sizing code | A harmless-looking fix can change a money decision | source code |
| Test verdict → confidence in the money path | A faked mechanism makes a green suite meaningless | test results |
| Gate, fork and Stryker runs → live data and secrets | Rails, the untouched wrapper, a clone of tracked files only | none (blocked) |
| Operator shell → mainnet fork RPC | Only the operator runs the fork suite; the URL is redacted | RPC URL |
| npm registry → `node_modules` | Exact pins; Stryker only in its throwaway clone | packages |
| Git hook → working tree | lefthook checks staged files and restores unstaged edits | source files |
| Measurements → CI verdict | Lint, type coverage, fake ban and branch floors block merges | reports |
| Audit tools → register verdicts | Records gate later commits | finding and card JSON |
| Rendered dashboard → operator actions | The typed RESET confirmation guards the circuit-breaker reset | control commands |

---

## Threat Register

`PD` is `.planning/phases/28-lint-zero-real-path-test-quality`. **W1..W4R** are the gate records in `PD/gate/`; W4R is `W4R-REVIEW-GATE-RESULT.json` (23 of 23 steps at `315c060f`). The number in brackets is the plan. By severity: 48 high, 28 medium, 4 low.

| Threat ID (plan) | Category | Component | Severity | Disposition | Mitigation / evidence | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-28-01 (01) | Tampering | decided cards, finding records | medium | mitigate | `set-triage.ts` and `set-ruling.ts` are the writers; W4R step `check.ts --stage triage` exit 0 | closed |
| T-28-02 (01) | Repudiation | operator won't-fix closures | medium | mitigate | `.planning/audit/tools/set-triage.ts:219-223` refuses without `--ruling`; all 26 records were added by 8781412e (28-51) | closed |
| T-28-03 (02) | Tampering | register checker (check.ts imports revert-proof.ts) | high | mitigate | `PD/28-OLD-SCRIPTS.md:12` names the four exports; the file was kept, imports intact at `check.ts:165`, `set-triage.ts:97`, `d120.ts:28` | closed |
| T-28-04 (03) | Denial of Service | register checker | high | mitigate | `scripts/revert-proof.ts` was not deleted; self-test 153/153 and triage pass at `PD/28-03-SUMMARY.md:80` | closed |
| T-28-SC (04) | Tampering | npm installs | high | mitigate | Exact pins in `package.json`; plan-time check at `PD/28-04-PLAN.md:68`; both audits report 0 at `PD/28-04-SUMMARY.md:125` | closed |
| T-28-05 (04) | Tampering | lefthook postinstall | medium | mitigate | `node_modules/lefthook/postinstall.js:4-13` runs only lefthook's own binary and returns early in CI | closed |
| T-28-06 (04) | Tampering | hook on half-staged files | low | accept | Operator accepted it as D-16, `PD/28-CONTEXT.md:105`; demonstrated at `PD/28-04-SUMMARY.md:74` | closed |
| T-28-07 (05) | Tampering | ABI text edit (as const, tuple) | high | mitigate | W1 recordings step exit 0; no commit since a745c2bf touches `test/realpath/recordings` | closed |
| T-28-08 (05) | Elevation of Privilege | dependency matrix (infra importing a domain) | medium | mitigate | Role is a caller argument, `src/infra/contractRead.ts:205`; imports at 25-51; W4R `check:deps` exit 0 | closed |
| T-28-09 (06) | Tampering | buy floor quote | high | mitigate | Guard intact at `src/submission/minOut.ts:31-43`; the phase diff only adds `v2QuoteOut` | closed |
| T-28-10 (07) | Spoofing | honeypot RoundtripResult status | high | mitigate | Typed at `src/safety/honeypot/checkerContract.ts:143-149`; over-range refused at `contractRead.ts:142` | closed |
| T-28-11 (07) | Information Disclosure | revert strings in logs | low | mitigate | `checkerContract.ts:223,349,422`; `sanitizeReason` call count per file is the same as at a745c2bf | closed |
| T-28-12 (08) | Tampering | malicious out-of-range decimals/uint answer (ASVS V5) | high | mitigate | `contractRead.ts:102-130,306-321`; buy and sell cases at `test/realpath/contractResult.test.ts:99,121` | closed |
| T-28-13 (08) | Spoofing | honeypot result with a masked status | high | mitigate | `contractRead.ts:132-144`; failed probe at `checkerContract.ts:173-176`, unsafe at 216-236; status 263 case at `test/unit/infra/contractRead.test.ts:146` | closed |
| T-28-14 (08) | Denial of Service | alert flood from one bad pool on every poll | medium | mitigate | Key chain:address:fn at `contractRead.ts:236-250`; alerts once at 287-289; a good answer re-arms | closed |
| T-28-15 (08) | Information Disclosure | raw answer bytes in alerts (ASVS V7) | low | mitigate | Alert text without raw bytes at `contractRead.ts:290-292`; log hex capped at 233 and 282 | closed |
| T-28-16 (08) | Denial of Service | check blocking an exit | high | mitigate | `test/realpath/contractResult.test.ts:121-168`: two bad polls sign nothing, then the sell completes | closed |
| T-28-17 (09) | Denial of Service | anti-rug listener leak (wrong handler passed to off) | high | mitigate | One stored `blockHandler` for on and off: `evaluate.ts:305,325,354,377`, `confirmGate.ts:140,154,162`; `registry.ts:36` | closed |
| T-28-18 (09) | Repudiation | swallowed rejections | medium | mitigate | All 18 AC-7 sites log an op (`PD/28-PROMISE-SITES.md` rows 1-18). Six older silent catches are teardown or already-alerted failures, outside AC-7 (see Notes) | closed |
| T-28-19 (10) | Tampering | money-path lint fixes (`??`, removed guard, arrow return) | high | mitigate | Guards listed at `PD/28-10-SUMMARY.md:76`; W1 recordings and census steps exit 0 | closed |
| T-28-20 (11) | Tampering | sanitizeReason rewrite | high | mitigate | Regexes unchanged, `src/safety/honeypot/sanitize.ts:61,64`; the planned config exception was not needed: its rule is not enabled (28-11-SUMMARY) | closed |
| T-28-21 (11) | Tampering | nonce lock lint fixes | high | mitigate | W1 and W4R census: 17 sites, 15 locked, floor 17, 0 problems | closed |
| T-28-22 (12) | Tampering | defaulted missing amount/fee/nonce | high | mitigate | Guard table in `PD/28-12-SUMMARY.md`; `minOut.ts:50`, `src/exit/pricing.ts:67`, `src/submission/mev/flashbots.steps.ts:155` throw, no default | closed |
| T-28-23 (12) | Denial of Service | nonce queue edits | high | mitigate | Head read once at `src/infra/concurrency/nonceAuthority.ts:401-402`; W1 census step exit 0 | closed |
| T-28-24 (13) | Tampering | data/ during the full run | high | mitigate | Verdict `untouched` at `PD/28-13-SUMMARY.md:101`; the step's exit 1 came from the 39-file test allowance | closed |
| T-28-25 (14) | Tampering | gate bypass by path spelling or cast | high | mitigate | `scripts/check-realpath-mocks.ts:227,569` (resolved file), 1155-1172 (casts, `never`); demonstrations at `PD/28-14-SUMMARY.md:90` | closed |
| T-28-26 (14) | Repudiation | PENDING growing | medium | mitigate | `PENDING` empty at `check-realpath-mocks.ts:1276`; stale entries fail at 1262; no commit after 28-14 added an entry | closed |
| T-28-27 (15) | Repudiation | weakened assertion to pass on the real path | high | mitigate | `PD/28-REVIEW.md` "Sampled tests": 40 prune rows match, no weakened assertion found | closed |
| T-28-28 (16) | Repudiation | weakened lock assertions | high | mitigate | Real `withNonceLock` held from outside, `test/realpath/modules/exit/sellNonceLock.test.ts:55-59` | closed |
| T-28-29 (17) | Repudiation | branch coverage claimed without a case per branch | medium | mitigate | One case per budget, `test/realpath/modules/exit/attemptBudget.test.ts:82-96`; read in full by the code review | closed |
| T-28-30 (18) | Repudiation | double-buy guard tested on a fake | high | mitigate | One signed public buy from the fake node, `test/realpath/modules/buy/noDoubleBuyReconcile.test.ts:222`; real lock at `buyNonceLock.test.ts:55-61` | closed |
| T-28-31 (19) | Repudiation | resume tested with faked queries | high | mitigate | `test/realpath/wiring/exitFailedHeldResume.test.ts:68,90` seeds with the bot's statement; `restartGraph` at 143 | closed |
| T-28-32 (20) | Repudiation | happy-path provider hiding failed inclusions | high | mitigate | `mevStrategies.test.ts:170,199` (never mined and replaced, status 0), `txManager.test.ts:154` (reorg); `mockProvider.ts` is gone | closed |
| T-28-33 (21) | Repudiation | rug signals tested on faked reads | high | mitigate | `test/realpath/modules/anti-rug/detectorEvaluator.test.ts:74-86` answers reads through `sc.node.setRead` | closed |
| T-28-34 (22) | Denial of Service | reconnect storms or listener leaks hidden by fakes | high | mitigate | `test/realpath/modules/anti-rug/wsReconnectBackfill.test.ts:111-130` (listener counts), 124 and 157 (one reconnect) | closed |
| T-28-35 (23) | Elevation of Privilege | API auth tested with faked session store | medium | mitigate | `test/integration/api/auth.test.ts:15` uses the real middleware, session store and routes; 401 cases from 113 | closed |
| T-28-36 (24) | Tampering | dashboard numbers tested against hand-built rows | medium | mitigate | `test/integration/api/trades.test.ts:42`, `risk.test.ts:49`, `test/helpers/riskRows.ts:39` use `insertTradeInTransaction` | closed |
| T-28-37 (25) | Elevation of Privilege | kill switch tested on faked checkpoints | high | mitigate | Whole-bot boot; nothing signed asserted at `test/realpath/wiring/killswitchCheckpoints.test.ts:88` | closed |
| T-28-38 (26) | Spoofing | honeypot verdict tested on a faked checker | high | mitigate | Checker answers through the fake node: `honeypotDispatch.test.ts:46,66`, `v3HoneypotIntegration.test.ts:66` | closed |
| T-28-39 (27) | Spoofing | Telegram allow-mode tested with a faked detector | high | mitigate | `test/unit/telegramListener.test.ts:216-252`: four modes and the empty-list rule; `alphaDrop` is real | closed |
| T-28-40 (28) | Tampering | preflight writing during tests | medium | mitigate | Read-only database step from `src/ops/preflight/runner.ts:42`; `dbPath.ts:157,493` open read-only; rails load in every project | closed |
| T-28-41 (29) | Tampering | schema drift between test DB and production | medium | mitigate | `test/helpers/testDb.ts:15-37` uses the production `migrateSchema` and migration steps | closed |
| T-28-42 (30) | Information Disclosure | fork RPC URL | medium | mitigate | Redaction still wired at `test/fork/setup.ts:32,65`; the helper's phase edits only add missing-value refusals | closed |
| T-28-43 (30) | Repudiation | fork fixes unproven until the operator run | medium | mitigate | `PD/28-FORK-RESULTS.json`: 54/54 on dafff142. Run 1 failed 3 cases of AUD-TESTI-022, fixed in dafff142; the register note now says so | closed |
| T-28-44 (31) | Information Disclosure | rails env loading change (Q-004) | high | mitigate | `test/rails/core.cjs:1406-1450` scrubs, then sets `test/.env.test` values; `loadEnvFile` wrapped at 856; W4R suite passed | closed |
| T-28-45 (31) | Repudiation | harness changes hiding test failures | medium | mitigate | `test/realpath/harness/world.ts:102-107` throws after teardown; `setup.ts:291-293` per test; W2 recordings 152/152 | closed |
| T-28-46 (32) | Elevation of Privilege | circuit-breaker reset confirmation | medium | mitigate | `test/unit/dashboard/anti-rug/interactiveComponents.test.ts:138-146`: wrong words stay disabled, RESET enables | closed |
| T-28-SC (32) | Tampering | testing packages | high | mitigate | Packages come from e07b1a22 (28-04); 889b0a1f (28-32) changes no dependency in `package.json` | closed |
| T-28-47 (33) | Tampering | test-identity rename matching | medium | mitigate | `title_before` path kept at `.planning/audit/tools/test-identity.ts:218-226`; self-test and triage at `PD/28-33-SUMMARY.md:144` | closed |
| T-28-48 (34) | Tampering | data/ during the full run | high | mitigate | W2 suite step, wrapped in `verify-prod-untouched`, exit 0 (it exits 1 on any data/ change) | closed |
| T-28-49 (35) | Tampering | a gate weakened by a lint fix | high | mitigate | Gates and their own tests run after the edits, `PD/28-35-SUMMARY.md` "Checks run"; W3 steps exit 0 | closed |
| T-28-50 (36) | Tampering | signing-script lint edits | high | mitigate | Edits listed at `PD/28-36-SUMMARY.md:85`; `scripts/recover-sell-ladys.ts:42-45`; W3 census and smoke exit 0 | closed |
| T-28-51 (37) | Repudiation | proof call texts changed by lint edits | high | mitigate | phase24 stage PASS at `PD/28-37-SUMMARY.md:85`; unchanged proof lines listed from line 70 | closed |
| T-28-52 (38) | Repudiation | proof call texts changed by lint edits | high | mitigate | phase24 stage PASS at `PD/28-38-SUMMARY.md:105` | closed |
| T-28-53 (39) | Tampering | harness lint edits moving recordings | high | mitigate | W3 recordings step exit 0; 152 of 152 at `PD/28-45-SUMMARY.md:63` | closed |
| T-28-54 (40) | Repudiation | assertions changed while typing tests | medium | mitigate | W3 suite 3112/3112; the code review found no weakened assertion in its sample | closed |
| T-28-55 (41) | Tampering | register lib edits | high | mitigate | Self-test 153/153 and triage PASS at `PD/28-41-SUMMARY.md:94` | closed |
| T-28-56 (42) | Tampering | removal of a needed guard | high | mitigate | Removals with their setters in `PD/28-42-SUMMARY.md` "D-12 removals"; W3 recordings and census exit 0 | closed |
| T-28-57 (42) | Tampering | Arbitrum block time fallback | medium | mitigate | `src/chain/registry.ts:350` sets it from all four templates; the fallback stays at `src/submission/txSettle.ts:104` | closed |
| T-28-58 (43) | Tampering | a gate's refusal weakened by a cond fix | high | mitigate | Gate tests run per task, `PD/28-43-SUMMARY.md:107`; W3 gate steps exit 0 | closed |
| T-28-59 (43) | Repudiation | lint bypass | low | accept | Documented at `PD/28-EXECUTION-RULES.md:8`; CI lint step at `.github/workflows/test.yml:205` | closed |
| T-28-60 (44) | Tampering | folder leakage between measurements | medium | mitigate | `scripts/check-type-coverage.ts:52,161` (ignores), 74 and 167 (empty measurement fails) | closed |
| T-28-61 (44) | Repudiation | floor lowered silently | medium | mitigate | `scripts/type-coverage-floors.json` is in git, one commit (3cd6a196), never lowered; below 99 refused at `check-type-coverage.ts:99` | closed |
| T-28-62 (45) | Tampering | data/ during the full run | high | mitigate | Verdict untouched at `PD/28-45-SUMMARY.md:68`; W3 suite step exit 0 | closed |
| T-28-63 (46) | Tampering | a deliberate break left uncommitted or committed | high | mitigate | Check in `PD/28-46-PLAN.md:94,120,146`; no 28-46 commit touches `src/`; W4R clean step exit 0 | closed |
| T-28-64 (46) | Denial of Service | nonce lock double-hand-out under interleaving | high | mitigate | `test/unit/properties/nonceLock.property.test.ts:12,40,51`: real `withNonceLock` under `fc.scheduler` | closed |
| T-28-65 (47) | Information Disclosure | .env or data/ in the working copy | high | mitigate | `PD/stryker/run.sh:92` clones; 96-103 and 113 refuse on `.env` or `data`; neither is git-tracked | closed |
| T-28-SC (47) | Tampering | Stryker packages | medium | mitigate | `PD/stryker/run.sh:107`: exact 10.2.0 with `--no-save`, in the clone; no Stryker entry in `package.json` | closed |
| T-28-66 (48) | Repudiation | survivors waved off as "cannot matter" | medium | mitigate | Reason per row in `PD/28-MUTATION.md`; final run reports in `PD/stryker/reports/*.final.*` | closed |
| T-28-67 (49) | Information Disclosure | .env or data/ in the working copy | high | mitigate | `PD/stryker/run.sh:96-103,113`; the final run found neither `.env` nor `data/` (`PD/28-49-SUMMARY.md`) | closed |
| T-28-68 (50) | Tampering | unreachable list inflating coverage | medium | mitigate | `scripts/check-coverage-floors.ts:242,245` (approved only), 224-231 (stale or covered fails); 389 entries, all approved | closed |
| T-28-69 (50) | Repudiation | areas compensating each other | medium | mitigate | `check-coverage-floors.ts:243-253` judges each area alone; 214-215 fail an empty area | closed |
| T-28-70 (51) | Repudiation | won't-fix without the operator | high | mitigate | `set-triage.ts:220`; all 26 rulings name D-25; verbatim answer at `PD/28-STOP2-LISTS.md:552` | closed |
| T-28-71 (52) | Repudiation | tests that reach an arm but assert nothing | medium | mitigate | Effects asserted, for example `test/realpath/modules/buy/intentRecovery.test.ts` (11 cases, 51 expects); W4R suite passed | closed |
| T-28-72 (53) | Repudiation | tests that reach an arm but assert nothing | medium | mitigate | Effects asserted, for example `test/realpath/modules/anti-rug/rugEventGaps.test.ts` (12 cases, 44 expects); W4R suite passed | closed |
| T-28-73 (54) | Denial of Service | CI time over the 45-minute cap | medium | mitigate | Cap at `.github/workflows/test.yml:28`; 27-minute estimate and 35-minute rule at `PD/28-54-SUMMARY.md:193` | closed |
| T-28-74 (54) | Repudiation | a finding left open at phase end | high | mitigate | Check at `PD/28-54-PLAN.md:124`; no AUD-TESTI, TESTU or TESTQ record is `confirmed` at HEAD | closed |
| T-28-75 (55) | Tampering | data/ during the full run | high | mitigate | data/ untouched at `PD/28-55-SUMMARY.md:60`; W4 and W4R wrapped suite steps exit 0 | closed |
| T-28-76 (56) | Information Disclosure | ETH_FORK_RPC_URL | high | mitigate | Operator ran it (`PD/28-FORK-RESULTS.json`); redaction at `test/fork/setup.ts:32,65`; no RPC URL found in the two run records | closed |
| T-28-77 (56) | Tampering | data/ during the fork run | high | mitigate | Found OPEN by the audit: the fork run printed no verdict. Closed after it: `verify-prod-untouched --manifest` against the 2026-12-09 backup, run 2026-12-23 after both fork runs: `verdict: untouched`, manifest equal (see the audit trail) | closed |

*Status: open · closed · open — below high threshold (non-blocking)*

### Notes

- **T-28-18:** the six silent catches are `src/anti-rug/signals/confirmGate.ts:184`, `src/anti-rug/subscription.ts:151` and `:209`, `src/app/resumeAntiRug.ts:247`, `src/detection/dexListener.ts:72` and `src/safety/liquidity.ts:109`. Five drop the error of an unsubscribe or a listener removal. The sixth waits for an arm whose failure that arm's own path alerts.
- **Process claims with no trace in the code** (not verifiable by reading): register files changed only through the tools (T-28-01), `--no-verify` never used (T-28-59), no agent read `ETH_FORK_RPC_URL` (T-28-76), the plan-time package check (T-28-SC, plan 04).
- **T-28-73:** CI has not run on this branch. The 27 minutes are an estimate until the ship pull request.

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-28-01 | T-28-06 | For a half-staged file lefthook sets the unstaged edits aside while the checks run and restores them (D-16, shown in 28-04-SUMMARY.md) | operator (D-16) | 2026-12-21 |
| AR-28-02 | T-28-59 | A local hook can be bypassed; CI blocks on the same checks whatever the hook did, and agents never use `--no-verify` | recorded at planning, plan 28-43; stated to the operator, not ruled (28-CONTEXT.md) | 2026-12-21 |

*Accepted risks do not resurface in future audit runs.*

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-23 | 80 | 79 | 1 | gsd-security-auditor (opus) |
| 2026-12-23 | 80 | 80 | 0 | orchestrator, T-28-77 only |

**T-28-77.** `npm run test:fork` has no `data/` verdict, and 28-FORK-RESULTS.json recorded file times only. The orchestrator ran `node scripts/verify-prod-untouched.ts --manifest C:/Users/jackc/crypto-snipe-bot-backups/2026-12-09/MANIFEST.json -- node -e 0` (run `vpu-20261223T180408-3516-bc1d9f`): all five files in `data/` equal the backup of 2026-12-09 in SHA-256, size and modified time, with no file added or removed. The backup is newer than the last change to `bot.db` (2026-12-08) and older than both fork runs (2026-12-23), so neither run changed `data/`.

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-23
