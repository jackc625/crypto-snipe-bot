# Phase 24: Capital-Safety Fixes — Specification

**Created:** 2026-11-13
**Ambiguity score:** 0.13 (gate: ≤ 0.20; 0.16 when the gate passed, then the edge and must-NOT probes closed more)
**Requirements:** 13 locked

## Goal

Every finding in the frozen Phase 24 population (107 register entries) is closed by a RED→GREEN real-path fix, by NOT-A-BUG with evidence, or by a recorded operator escalation. Each fix is re-proven by a revert script that an agent other than its author re-runs. The register then shows zero confirmed S0/S1 findings outside `fixed` or an explicit escalation, with nothing closed automatically. All of this happens on the current file layout.

## Background

Measured on 2026-11-13 at `3b7f30c` (`main`, after the Phase 23 merge):

- **Register:** 51 canonical S0/S1 entries. 44 are `confirmed` and open (1 S0: AUD-BUY-001; 43 S1). 7 are `fixed` by the Phase 22 rails. The operator acknowledged all 44 in TRIAGE-REVIEW-01. The register also holds 76 confirmed S2, 79 confirmed S3 and 59 confirmed S4 entries, plus 23 `candidate` entries that were never triaged.
- **Real-path proof already in place:** `test/realpath/triage/` holds 56 `AUD-*.test.ts` files with 99 `knownBug()` claims. Each claim passes while its bug reproduces and throws "looks fixed" when the bug stops. `test/realpath/recordings/` holds 21 golden-master scenarios. 20 of them carry `SUSPECT(<ids>)` tags, some naming Phase 29 IDs (for example AUD-ANTIRUG-015, -024, AUD-BUY-037, AUD-EXIT-027).
- **Gates already in place:** `npm run check:census` (23 signing sites: 10 locked, 13 unlocked and listed, floor 23); `npm run check:commits` (a `behavior:` commit must cite an `OD-<n>` or `AUD-<AREA>-<NNN>` ID); `npm run check:recordings-compared`; `npm run check:realpath-mocks`; `check.ts --stage triage` (PASS). The full railed suite was 209 files and 1558 tests at the Phase 23 wave-13 gate.
- **Decision cards:** 45 open cards are in this phase's discussion: OD-6, -11, -14 to -18, -25 to -55, -57 (the AUD-DB-009/010 part), -58, -59, -64, -65, -67 and -69. 14 population entries have no card.
- **Fork:** no real `npm run test:fork` has run under the Phase 22 rails. UFV-01..05 (rails) and UFV-06..09 (fork questions on AUD-ANTIRUG-003, AUD-BUY-015, AUD-BUY-033, AUD-EXIT-003) are listed in `.planning/audit/inputs/unrun-fork-verifications.json` with owner Phase 25. The OD-14 card wants a fork replay of the LADYS position and rug fixtures before it is ruled.
- **Hand-offs from earlier phases:** `test/realpath/triage/fixtures/AUD-API-002-restart.ts` mirrors the private `onRestart` and is pinned by a hash, so the AUD-API-002 fix must replace it. The temp copy of WAL databases made by the startup DB probe was routed here by 22-SECURITY and is not in the register. The interim rule "no deliberate buy until AUD-BUY-001 and AUD-ANTIRUG-025 are fixed" is in STATE.md.
- **Secrets on the operator path:** AUD-DB-010 puts the RPC URL with its API key into the fatal log and a Telegram message when a preflight RPC check fails. AUD-DB-009 logs the Telegram bot token on any failed alert.
- **Bot state:** OFF for all of v7.0. `ENABLED_CHAINS=eth`. BSC, Base and Arbitrum are fail-closed.

### Frozen population (107 entries)

| Group | Count | Entries |
|-------|-------|---------|
| A. Confirmed S0/S1 to fix | 43 | AUD-ANTIRUG-001, -002, -003, -004, -005, -018, -025 · AUD-API-001, -002, -008 · AUD-BUY-001 (S0), -002, -003, -004, -005, -006, -007, -008, -010, -011, -015, -025, -027, -028, -030, -033 · AUD-DB-001, -002, -003, -004 · AUD-EXIT-001, -002, -003, -007, -008, -009, -013, -014, -015 · AUD-TX-001, -002, -003, -009 |
| A′. Confirmed S1 closed by existing escalation | 1 | AUD-SCRIPTS-002 (ESC-SCRIPTS-01, "Acknowledge. Decide in phase 29"; card OD-68) |
| B. Confirmed S2–S4 on a Phase 24 card | 34 | AUD-ANTIRUG-008, -010, -017 · AUD-API-003, -004, -015, -016, -017 · AUD-BUY-013, -016, -029, -032 · AUD-DASH-003 · AUD-DB-013, -014, -021 · AUD-EXIT-004, -005, -010, -016, -019, -021, -022, -024, -025, -026 · AUD-TX-007, -008, -010, -011, -012, -016, -019, -021 |
| C. Candidates on a Phase 24 card (triage first) | 14 | AUD-ANTIRUG-006, -019, -020, -021 · AUD-BUY-014 · AUD-DB-015 · AUD-EXIT-006, -011, -017, -018, -020, -023 · AUD-TX-018, -020 |
| D. Card-less findings linked to Phase 24 fixes | 6 | AUD-BUY-036 (with ANTIRUG-018), AUD-BUY-038, AUD-TX-027 (with TX-007), AUD-TX-028, AUD-TX-029, AUD-TX-030 |
| E. Named by CAP-18 | 1 | AUD-TX-026 |
| F. Cards marked "Phase 24 or Phase 29" | 5 | AUD-BUY-017, -021 (OD-31) · AUD-BUY-018 (OD-32) · AUD-BUY-019 (OD-33) · AUD-SCRIPTS-004 (OD-69) |
| G. Log secrets on the operator path | 2 | AUD-DB-009, AUD-DB-010 (OD-57, redaction part only) |
| H. New finding to register | 1 | Startup DB probe leaves a WAL database copy in the OS temp folder (22-SECURITY) |

## Requirements

1. **Frozen population and closure (CAP-17, AUDIT-05)**: Every entry in the frozen population ends in exactly one closed state, and the verdict is computed over the frozen list.
   - Current: The population exists only as this table. `check.ts --stage triage` judges the Phase 23 population of 61 entries, not Phase 24's.
   - Target: A committed population file lists the 107 entries. A Phase 24 register check passes only when each entry is `fixed` (with its R2 proof), `NOT-A-BUG` (with evidence; for S0/S1 also an operator ruling), `duplicate_of` a closed entry, or covered by a recorded operator escalation. An entry leaves the list only through a recorded operator ruling that names it.
   - Acceptance: AC-01 to AC-08.

2. **RED→GREEN proof and independent re-run**: Each fix is proven mechanically, and someone other than its author re-runs the proof.
   - Current: Phase 23 left a RED test (a `knownBug` claim) for every confirmed S0/S1. There is no fix-revert proof tool, and the roadmap's "separate reviewer" is undefined.
   - Target (amended 2026-11-13 by the operator during `/gsd-plan-phase 24`: each fix is proven at its own commit, not on the wave-gate tree): A committed script takes a finding ID and finds its fix commits through their `Fixes:` trailers. It proves the fix **at the finding's own last fix commit**. The RED tree is that commit with only that finding's fix changes in `src/` (and `scripts/` or `dashboard/` where the fix lives) reversed; everything else, tests included, stays as committed there. The finding's real-path test must fail there on its correct-behavior assertion. The GREEN tree is that commit as committed, and the test must pass. Because the proof sits at the fix's own position, later commits never affect whether the reversal applies. Separately, the full railed suite passes at the wave-gate head, which shows every fix still holds. At every wave gate an agent that wrote none of the wave's fixes re-runs the script for every finding closed in that wave, in a clean checkout, and commits the output under the phase directory.
   - Acceptance: AC-09 to AC-15.

3. **Candidate triage before fixing**: The 14 group-C candidates are proven or disproven before any fix touches them.
   - Current: All 14 are `candidate`, read from code only.
   - Target: Each one gets a committed expected-fail real-path test (Phase 23 `knownBug` form) or NOT-A-BUG with evidence. A confirmed candidate is then fixed under R2. An unreproducible candidate stays open for operator review and is never fixed blind.
   - Acceptance: AC-16 to AC-18.

4. **Nonce authority and failure containment (CAP-05, CAP-10, CAP-11, CAP-18; OD-6, OD-17)**: Monitoring cannot be silently stopped, and anti-rug never waits behind a buy.
   - Current: There is no `unhandledRejection` handler. Four confirmed crash paths kill the process (AUD-ANTIRUG-002, AUD-API-008, AUD-TX-009, AUD-BUY-005). `withNonceLock` is a non-reentrant promise chain with no owner tracking and no wait bound (AUD-TX-001). A buy escalation holds the lock ahead of anti-rug (AUD-TX-003, AUD-EXIT-014). The process lock follows the OS user and `HOME` (AUD-TX-026).
   - Target, with these outcomes locked by REQUIREMENTS.md: a rejected handler is contained, and a global `unhandledRejection` handler alerts and shuts down in a controlled way; re-entrant acquisition of one wallet's lock throws; lock waits are bounded and alerted; an anti-rug emergency sell gets the wallet's nonce authority ahead of an in-flight buy escalation; a second bot process on the same wallet is refused whatever its OS user, `HOME` or `USERPROFILE`, or an operator decision records why the per-user lock stays. The `src/utils/processLock.ts` header comment is corrected in the same change.
   - Acceptance: AC-19 to AC-26.

5. **Buy path, V2 and V3 (CAP-01, -02, -04, -06, -09, -14, -16; OD-15, -16, -18, -25, -26 to -28)**: No buy can be lost, double-fired, submitted unprotected, triggered by an unauthorized source, or sized against disabled limits.
   - Current: Confirmed on the real path: AUD-BUY-001 (S0), -002, -003, -004, -006, -007, -010, AUD-DB-001 and AUD-DB-004.
   - Target, with these outcomes locked by REQUIREMENTS.md: a landed buy is always held and armed, never recorded as failed; no transaction with `minOut = 0` reaches the broadcaster; one `chain:token` yields exactly one submission; invalid numeric env values fail boot through one shared parser used by the risk manager, config and dashboard routes; an empty Telegram allowlist denies, with AND/OR semantics per OD-16; a crash between submission and the trade row cannot leave an untracked position (OD-18; schema 7→8 if adopted, or NOT-A-BUG if proven closed); `tokenSafety.simulateSell` and `maybeApproveForChain` are deleted.
   - Acceptance: AC-27 to AC-35.

6. **Exit and anti-rug path (CAP-03, -07, -08, -12, -13, -15; OD-11, -14, -35 to -37, -45, -51)**: Every held position is monitored at the correct price, its sells are bounded and private, and anti-rug survives a dashboard stop and WebSocket reconnects.
   - Current: Confirmed on the real path: AUD-EXIT-001, -002, -003, -015, AUD-API-002, AUD-ANTIRUG-001, AUD-BUY-008, AUD-ANTIRUG-025. Sell approvals go to the public mempool with default fees (AUD-EXIT-004, AUD-BUY-029).
   - Target, with these outcomes locked by REQUIREMENTS.md: private sells (V2/V3, full and partial) carry the OD-14 minOut; an exit monitor without an initial price retries with an alert; pricing is decimals-correct and an entry price of 0 cannot disable the stops; approvals respect the fee ceiling and go privately through `withNonceLock`, or an operator decision records why not; dashboard stop-chain and WS reconnects leave anti-rug armed for every held position, under a single per-chain WebSocket owner that leaks no provider.
   - Acceptance: AC-36 to AC-44.

7. **Decision traceability and recordings**: Every behavior change traces to an ID, and the golden master moves only through cited behavior commits.
   - Current: 45 cards are open. 14 population entries have no card. Recordings carry `SUSPECT` tags for in-scope IDs.
   - Target: discuss-phase records the operator's ruling on each card before the wave that needs it. A ruling can only choose among options that meet the REQUIREMENTS.md outcomes in R4–R6. For each card-less entry, discuss-phase records whether its fix has real alternatives. If it does, a card is made and ruled. If not, the finding ID alone is cited. Every behavior change is a `behavior:` commit citing every finding it closes and their card IDs. Recordings change only in `behavior:` commits.
   - Acceptance: AC-45 to AC-50.

8. **First real fork run (pulled forward from Phase 25)**: The fork rails and every fork question this phase depends on are answered on a real mainnet fork before the fixes that rely on them.
   - Current: There are no real fork runs. UFV-01..09 are owned by Phase 25. The OD-14 replay has not run.
   - Target: `npm run test:fork`, wrapped by `scripts/verify-prod-untouched.ts`, runs UFV-01..05, then UFV-06..09 and the OD-14 replay of the LADYS position and rug fixtures. Each result is recorded against its UFV ID or OD-14. Phase 25 success criterion 6 and the UFV owner fields move to Phase 24.
   - Acceptance: AC-51 to AC-55.

9. **Real-data proof for database changes**: Any schema or stored-data change is also proven on a copy of the real database.
   - Current: Tests use real migrations on synthetic rows. The real `data/bot.db` holds the v6.17 trade history (a SAFE-01 backup exists).
   - Target: Every schema change (for example 7→8 under OD-18), and every change to how stored amounts are read (for example OD-58 units), is run on a copy of the real `bot.db` built from the verified SAFE-01 backup.
   - Acceptance: AC-56 to AC-59.

10. **Operator preflight on the real .env**: The stricter checks are shown to accept the operator's real configuration before the phase closes.
    - Current: Tests cannot read the real `.env`, so no check shows the bot still passes preflight on it.
    - Target: After the last behavior change, the operator runs the read-only `npm run preflight` on the real `.env`. It passes, or every failing key is listed with the value to use and the operator fixes `.env` before close. Every new or changed env rule is in `.env.example` with a default and a one-line description.
    - Acceptance: AC-60 to AC-62.

11. **Signing census after every wave**: Every signing path stays under `withNonceLock`, and the count can't silently fall.
    - Current: Floor 23. The `src/utils/tokenSafety.ts` (`simulateSell`) row is a listed unlocked exception (AUD-BUY-007).
    - Target: `npm run check:census` passes at every wave gate. Each removed site lowers the floor in the same commit, citing its finding. New sites are locked, and the floor ratchets up to the measured count at each wave gate.
    - Acceptance: AC-63 to AC-64.

12. **No database copy left in the OS temp folder**: The startup DB probe leaves no copy of trade data behind.
    - Current: The probe copies a WAL-mode database to the OS temp folder. A crash or a failed cleanup leaves the copy behind (22-SECURITY).
    - Target: The issue is registered as a finding, then fixed so that no probe copy exists in the OS temp folder after the probe returns or throws, or after the process is force-killed and restarted.
    - Acceptance: AC-65.

13. **Secret redaction before the operator step (AUD-DB-009, AUD-DB-010)**: No key or token reaches a log or Telegram during the operator preflight step.
    - Current: A failed alert logs the bot token through `err.config.url`. A failed preflight RPC check embeds the RPC URL, with its API key, in the fatal log and the Telegram message.
    - Target: Both are fixed before R10's operator step. Card OD-57's log audit and key rotation parts stay in Phase 29 unless the operator rules otherwise.
    - Acceptance: AC-66 to AC-67.

## Boundaries

**In scope:**
- Every fix, triage, and closure for the 107 population entries, on the current layout
- The revert-proof script and the per-wave independent re-run with committed output
- A Phase 24 population file and a register check that judges it
- Registering the temp-copy finding (group H)
- The first real fork run: UFV-01..09 and the OD-14 replay, with Phase 25 criterion 6 and the UFV owner fields moved to Phase 24
- Real-DB-copy checks for schema and stored-data changes
- The operator `npm run preflight` step on the real `.env`, and `.env.example` updates
- Census floor changes, the AUD-API-002 restart-fixture replacement, and re-recording golden masters through `behavior:` commits
- New cards for card-less fixes that have alternatives, ruled in discuss-phase
- Updating STATE.md (the deliberate-buy interim rule) and ROADMAP/REQUIREMENTS traceability to match this scope

**Out of scope:**
- AUD-SCRIPTS-002 and cards OD-68 and OD-70 (script exclusion, broken scripts) — Phase 29 by operator ruling ESC-SCRIPTS-01
- Confirmed S2–S4 findings with no Phase 24 card and no link to a Phase 24 fix — Phase 29 (AUDIT-07)
- OD-57's log audit and key rotation — Phase 29 unless ruled in
- OD-63 typed env schema (AUD-DB-011, -016, -020) — Phase 27 owns the single config module; CAP-06's shared parser covers only the risk, config and dashboard numeric keys
- Implementing OD-9 and OD-10 — Phase 25 Wave 3; discuss-phase may rule them
- OD-66 dashboard trust boundary and OD-56 / AUD-TX-006 (getBundleStatsV2) — Phase 29
- Any live claim (relay inclusion, a mainnet transaction) — Phase 32 (D-EVIDENCE-BAR); a fork proves calldata and accounting, not inclusion
- File moves and splits, formatting, lint burn-down, and dependency bumps — Phases 25–28
- Enabling BSC, Base or Arbitrum — deferred (HONEY-04, ANTIRUG-15); non-ETH-path findings in the population are still fixed and proven on the harness
- ETH checker redeploy — Phase 30
- The Phase 22 audit-ledger refresh (`check.ts --stage final` bookkeeping FAILs) — not a capital item; a later ledger refresh owns it

## Constraints

- **Runtime:** every command runs on Node 22.16.0 by absolute path (STATE D-21). Never use `nvm use`. Run full-suite gates in the foreground.
- **Bot stays OFF:** nothing boots `src/main.ts` or `src/bot.ts` on the real `.env`. The only operator command run on the real `.env` is `npm run preflight`. Operator commands are single lines.
- **Rails:** every test and fork run goes through the Phase 22 rails. `verify-prod-untouched` wraps every full run, and the fork RPC URL is a shell-only key, never in `test/.env.test`.
- **Fork:** the operator supplies a mainnet fork RPC URL. Contracts stay on the current root Hardhat 2 setup (Phase 25 relocates them).
- **Layout:** no file moves, renames or reformatting, and no dependency bumps. Fixes land in the files where the bugs are today.
- **Wave gates:** each wave closes with the full railed suite, `check:census`, `check:commits`, `check:recordings-compared`, `check:realpath-mocks`, the Phase 24 register check, and the R2 independent re-run. The trace changes only in cited `behavior:` commits.
- **Conventions cited by every plan:** D-STOP-THE-LINE, D-NONCE-AUTHORITY-ALL, D-ROLLBACK, D-EVIDENCE-BAR, D-FORK-REHEARSAL, D-ALERTS, D-ENV-EXAMPLE [USER-BINDING], D-TEST-BOTH.
- **Standing operator instruction (2026-11-11):** executors grade, register and continue; no session stops to ask about grading. Re-surfacing a new S0/S1 (D-STOP-THE-LINE) is a notice, not a grading question.
- **Ordering:** the fork run (R8) precedes fixes of AUD-BUY-015, AUD-BUY-033, AUD-ANTIRUG-003, AUD-EXIT-003 and the OD-14 ruling. AUD-DB-009/010 are fixed before the R10 operator step. Each card is ruled before its wave.

## Acceptance Criteria

**R1 — Population and closure**
- [ ] AC-01: A committed population file lists exactly the 107 entries in the Background table, and the Phase 24 register check reads its verdict from that file, not from a live query of the register.
- [ ] AC-02: The register check passes with zero population entries still `confirmed` or `candidate`. Each entry is `fixed` (with an R2 proof file), `NOT-A-BUG` (with evidence), `duplicate_of` a closed entry, or bears an escalation reference to a recorded operator ruling.
- [ ] AC-03: Zero confirmed S0/S1 findings in the whole register sit outside `fixed`, `verified`, or an explicit operator escalation (roadmap criterion 5).
- [ ] AC-04: An entry missing from the register, or re-graded below S1 during the phase, still counts in the verdict. Removing an entry from the population file needs a recorded operator ruling that names it, and the check fails otherwise.
- [ ] AC-05: A test that covers several findings asserts each one separately, and each finding names its own test.
- [ ] AC-06: After every fix commit, the full realpath triage suite runs. Any `knownBug` claim that flips to "looks fixed" must belong to a finding the commit names, and an unnamed flip fails the gate.
- [ ] AC-07: The wave-gate register check runs on the merged tree after every plan in the wave has landed.
- [ ] AC-08: A new S0/S1 found mid-phase is re-surfaced to the operator at once and owned by a decimal phase 24.x unless the operator rules otherwise. A new S2–S4 is registered with the executor's grade and joins the population only if it sits on a Phase 24 card; otherwise its owner is Phase 29.

**R2 — Proof and re-run**
*R2 was amended on 2026-11-13 by the operator (proof at each fix's own commit). AC-09 and AC-12 keep their meaning. AC-11 and AC-14 are rewritten below.*
- [ ] AC-09: For each `fixed` entry, the proof script's RED run fails on the finding's correct-behavior assertion. A setup error, type error, import error or timeout counts as a failed proof.
- [ ] AC-10: RED and GREEN each run twice in a row, and any disagreement between the two runs fails the proof.
- [ ] AC-11: The proof runs at the finding's own last fix commit, never on the wave-gate tree, so later commits cannot affect it. A reversal that does not apply cleanly there fails the proof and is never treated as a pass. Separately, the full railed suite passes at the wave-gate head.
- [ ] AC-12: A fix that deletes code (for example `simulateSell`) is proven by restoring the deleted code and showing its test fails.
- [ ] AC-13: An entry closed without a fix commit (NOT-A-BUG, escalation or duplicate) is reported by the script as "no fix commit", never as a passing proof.
- [ ] AC-14: When one fix closes several findings, the script proves each finding's own test. When one finding needs several commits, those commits are consecutive (no other commit between them) and are reversed together at the last of them.
- [ ] AC-15: Every wave gate has a committed re-run output, produced in a clean checkout by an agent that wrote none of that wave's fixes, covering every entry closed in the wave.

**R3 — Candidate triage**
- [ ] AC-16: Each of the 14 candidates has either a committed expected-fail real-path test (with a `knownBug` claim) or NOT-A-BUG with evidence, recorded before any fix commit touches that finding.
- [ ] AC-17: A candidate that cannot be reproduced stays open, is listed for operator review, and gets no fix commit.
- [ ] AC-18: A candidate found to duplicate another entry is marked `duplicate_of` and closes with that entry.

**R4 — Nonce authority and containment**
- [ ] AC-19: Each crash-class finding (AUD-ANTIRUG-002, AUD-API-008, AUD-TX-009, AUD-BUY-005) passes its real-path test with the global `unhandledRejection` handler removed, so the fix is at the source. A separate test proves the global handler alerts (D-ALERTS) and starts controlled shutdown.
- [ ] AC-20: A second rejection during controlled shutdown starts no second shutdown and skips no shutdown stage.
- [ ] AC-21: An op holding wallet W's lock that, through any awaited call chain, requests W's lock again gets a thrown error naming re-entrancy, and does not wait.
- [ ] AC-22: A lock wait that reaches its bound emits an alert with a dotted `op` field and a remediation pointer. The waiting op then fails clean, never proceeding without the lock. A configurable bound is in `.env.example`.
- [ ] AC-23: Wallet A's lock never delays an op on wallet B.
- [ ] AC-24: With a buy escalation holding wallet W's lock, an anti-rug emergency sell on W is signed before any further buy-escalation attempt. Two anti-rug sells are served in arrival order, both ahead of any waiting routine op.
- [ ] AC-25: A second bot process on the same wallet is refused when it starts under a different OS user, `HOME` or `USERPROFILE`, or from a different working directory. Alternatively, an operator decision records why the per-user lock stays. The `processLock.ts` header comment is corrected in the same change.
- [ ] AC-26: After the holding process is force-killed, a new start acquires the lock with no manual cleanup.

**R5 — Buy path**
- [ ] AC-27: A buy that landed on-chain, with any post-submit bookkeeping error, ends with a `trades` row not marked failed, an armed exit monitor and an armed anti-rug subscription, for both V2 and V3. This also covers the deliberate buy (AUD-BUY-001) after its script exits.
- [ ] AC-28: A quote failure, a quote of 0, a computed `minOut` of 0, or a slippage setting that yields 0 skips the buy, with an alert. The fake broadcaster records zero transactions with `amountOutMin = 0`.
- [ ] AC-29: Any two detection events for one token on one chain (WS + HTTP, V2 + V3 pools, Telegram + factory), fired concurrently, produce exactly one submission. A checksummed and a lowercase address count as the same token. The same token on two chains produces two submissions.
- [ ] AC-30: With `MAX_OPEN_POSITIONS = k` and k+1 concurrent qualifying events for different tokens, exactly k buys are submitted. The same holds for the exposure cap.
- [ ] AC-31: Values such as `abc`, `ten`, `10abc`, `NaN`, `Infinity`, and out-of-range values (for example a negative where none is allowed) fail boot for every numeric risk, config and dashboard key, through one shared parser. An unset key uses its documented default. What `''` means is ruled per card and recorded in the env snapshot.
- [ ] AC-32: An empty Telegram allowlist denies every message. Sender-only, channel-only and both-set allowlists behave exactly as ruled in OD-16.
- [ ] AC-33: A process killed at each of four points (before the write-ahead record, after it but before broadcast, after broadcast but before the trade row, after the trade row) restarts with exactly one tracked position, or none when nothing was broadcast. An untracked landed buy never results. Alternatively, the entry closes NOT-A-BUG with evidence and an operator ruling.
- [ ] AC-34: `tokenSafety.simulateSell` and `maybeApproveForChain` no longer exist, and no import of them remains.
- [ ] AC-35: The STATE.md rule "no deliberate buy until AUD-BUY-001 and AUD-ANTIRUG-025 are fixed" is updated once both are `fixed` with R2 proofs.

**R6 — Exit and anti-rug**
- [ ] AC-36: Every private sell (V2/V3, full and partial) sent to the fake relay carries the OD-14 `amountOutMin`. Where OD-14 allows 0, it is only on the paths the ruling names.
- [ ] AC-37: Sell `minOut` is rounded down and never exceeds the quote it was derived from.
- [ ] AC-38: An exit monitor whose first price quote fails retries and alerts. It ends with a working monitor once quotes succeed, never with no monitor.
- [ ] AC-39: The exit price is correct for tokens with 0, 6, 9 and 18 decimals. An entry price of 0 or a non-finite one is rejected and re-probed, so the stop-loss and trailing stop still fire. A price exactly at a threshold keeps today's comparison unless a card rules otherwise.
- [ ] AC-40: An anti-rug exit and a routine exit on the same token produce exactly one sell, with anti-rug taking precedence as ruled in OD-45.
- [ ] AC-41: Approvals sent by the bot are capped by the ruled fee ceiling and go privately through `withNonceLock`, or an operator decision records why not.
- [ ] AC-42: After a dashboard Stop then Start, and after N forced WebSocket reconnects, every held position has an armed anti-rug subscription. Each chain has exactly one live provider, and the listener counts equal the Phase 23 ordering-test baseline. A held count of 0 also leaks nothing.
- [ ] AC-43: A rug log emitted while the socket is down is acted on exactly once after reconnect.
- [ ] AC-44: `test/realpath/triage/fixtures/AUD-API-002-restart.ts`'s mirror is replaced by the real dashboard Start path, and its entry is removed from the source-text gate allow list.

**R7 — Traceability and recordings**
- [ ] AC-45: Every card for an in-scope entry has a recorded operator ruling, and no fix commit for an entry comes before its card's ruling commit.
- [ ] AC-46: No ruling allows an outcome that R4–R6 forbid. A ruling that would requires REQUIREMENTS.md to be edited first.
- [ ] AC-47: Every card-less entry has a recorded "has alternatives / one obvious fix" call from discuss-phase. If an executor finds alternatives on a fix recorded as "one obvious fix", that fix pauses for an operator ruling, and the executor does not pick one.
- [ ] AC-48: Every `behavior:` commit cites every finding it closes and those findings' card IDs, and `npm run check:commits` passes.
- [ ] AC-49: No `SUSPECT(...)` tag in `test/realpath/recordings/` names an in-scope ID, and no `knownBug` claim names an in-scope ID. Tags and claims for out-of-scope IDs may remain. `public-v2-buy` is re-recorded through a `behavior:` commit citing AUD-BUY-016.
- [ ] AC-50: `npm run check:recordings-compared` passes, and every recording change sits in a `behavior:` commit.

**R8 — Fork run**
- [ ] AC-51: UFV-01..05 pass before any replay or fork question runs.
- [ ] AC-52: A missing or empty fork RPC URL makes the fork run fail with a named error, never skip and report green.
- [ ] AC-53: UFV-06..09 and the OD-14 replay each record a pinned fork block number and a result committed against their ID. A re-run at the same block gives the same result.
- [ ] AC-54: If the OD-14 replay shows the anti-rug private sell does not land with the proposed minOut, this is re-surfaced to the operator before OD-14 is ruled.
- [ ] AC-55: ROADMAP Phase 25 criterion 6 no longer lists UFV-01..09, and each UFV entry's owner reads Phase 24.

**R9 — Real-data proof**
- [ ] AC-56: For each schema or stored-data change, a check builds a copy of `bot.db` (with its WAL contents) from the SAFE-01 backup after re-verifying the backup's hash manifest. It migrates the copy, and asserts the same row count per table, the expected risk-query values for the existing rows, and unchanged kill-switch state.
- [ ] AC-57: Running the migration a second time on the migrated copy changes nothing. A build at the previous schema version refuses the migrated copy (the Phase 22 newer-schema guard).
- [ ] AC-58: The copy is never created under `data/` and is deleted when the check ends, including when the check fails.
- [ ] AC-59: The checksum and mtime of the live `data/bot.db` are unchanged across every such check.

**R10 — Operator preflight**
- [ ] AC-60: After the last behavior commit, the operator's `npm run preflight` run on the real `.env` reports PASS, or the phase records every failing key with the value to use and a later PASS after the operator's fix.
- [ ] AC-61: A key that a new rule requires and that is missing from `.env` fails preflight with the key's name.
- [ ] AC-62: A test fails if any key read by the new parsers or rules is missing from `.env.example`, or lacks a default and a one-line description there.

**R11 — Census**
- [ ] AC-63: `npm run check:census` passes at every wave gate with zero unlocked `src/` sites. The commit deleting `simulateSell` removes its exception row and lowers the floor to 22, citing AUD-BUY-007. Every other removed site lowers the floor in its own commit, citing its finding.
- [ ] AC-64: At each wave gate the floor equals the measured locked-site count, so new locked sites raise it.

**R12 — Temp copy**
- [ ] AC-65: After the probe returns, after it throws, and after a force-kill during the probe followed by a restart, the OS temp folder holds no file created by the probe.

**R13 — Secret redaction**
- [ ] AC-66: A test injects a sentinel key as a URL path segment, a query parameter, URL userinfo, and a percent-encoded form, and a sentinel Telegram token. It then forces a failed alert and a failed preflight RPC check. The sentinel's raw and percent-encoded forms appear in no log line, no Telegram body and no `err` field.
- [ ] AC-67: With Telegram unset, preflight still prints the failing-key list and makes no Telegram request. An RPC URL with no key goes through the same redaction without error.

**Prohibitions (must-NOT)**
- [ ] AC-68: No Phase 23 triage test or recording is weakened or deleted to reach GREEN. A converted test only loses its `knownBug` marker and keeps or strengthens its correct-behavior assertion, which the R2 revert proof shows still detects the bug.
- [ ] AC-69: No env flag or runtime switch restores old behavior (fail-open minOut, old lock semantics, allow-all Telegram, or any replaced path).
- [ ] AC-70: No signing path runs outside `withNonceLock`. The anti-rug priority lane lives inside the lock, not around it.
- [ ] AC-71: No risk default, anti-rug dry-run/live state, or other trading behavior changes without a `behavior:` commit citing its finding and card IDs.
- [ ] AC-72: No S0/S1 entry is closed NOT-A-BUG without a recorded operator ruling.
- [ ] AC-73: No live-network write happens during the phase: no bot boot on the real `.env`, no mainnet or testnet transaction or deploy, no relay call, and no real Telegram send. Every railed run reports `nonLoopbackAllowed 0` and `telegramAllowed 0`.
- [ ] AC-74: The live `data/bot.db` is never opened for writing, as shown by `verify-prod-untouched` on every full run.
- [ ] AC-75: No API key or token reaches a log, a Telegram message or the chat transcript during the operator preflight step (R13 lands first).

## Edge Coverage

**Coverage:** 49/49 applicable edges closed (44 covered, 5 dismissed) · 0 unresolved. The engine raised 42 rows; 7 were added by hand.

| Category | Requirement | Status | Resolution / Reason |
|----------|-------------|--------|---------------------|
| adjacency | R1 | ✅ covered | AC-05 (one test, several findings) |
| empty | R1 | ✅ covered | AC-04 (missing or re-graded entry still counts) |
| ordering | R1 | ✅ covered | AC-06 (unnamed knownBug flip fails the gate) |
| idempotency | R1 | ⛔ dismissed | The register check only reads committed files; a re-run on an unchanged tree cannot differ |
| concurrency | R1 | ✅ covered | AC-07 (merged-tree gate), AC-08 (new findings mid-phase) |
| adjacency | R2 | ✅ covered | AC-14 (one fix, several findings; several commits, one finding) |
| empty | R2 | ✅ covered | AC-12 (deletion fix), AC-13 (no fix commit) |
| ordering | R2 | ✅ covered | AC-11 (proof at the fix's own commit; an unclean reversal fails; full suite at the wave-gate head) |
| idempotency (added) | R2 | ✅ covered | AC-10 (each side run twice) |
| adjacency | R3 | ✅ covered | AC-18 (duplicate candidate) |
| empty | R3 | ✅ covered | AC-17 (unreproducible candidate) |
| ordering | R3 | ✅ covered | AC-16 (triage before fix) |
| unclassified | R4 | ✅ covered | Resolved by the added rows below |
| concurrency (added) | R4 | ✅ covered | AC-21, AC-23, AC-24 |
| boundary (added) | R4 | ✅ covered | AC-22 (wait reaches bound) |
| idempotency (added) | R4 | ✅ covered | AC-20 (second rejection in shutdown), AC-26 (lock after kill) |
| boundary | R5 | ✅ covered | AC-28 (quote 0, minOut 0, 100% slippage), AC-30 (k+1 events) |
| adjacency | R5 | ✅ covered | AC-29 (same token across sources; two chains) |
| empty | R5 | ✅ covered | AC-32 (empty allowlist), AC-31 (unset key) |
| ordering | R5 | ✅ covered | AC-33 (kill at four points) |
| precision | R5 | ✅ covered | AC-31 (`10abc`, `NaN`, `Infinity`, range) |
| encoding (added) | R5 | ✅ covered | AC-29 (checksummed vs lowercase address) |
| concurrency (added) | R5 | ✅ covered | AC-29, AC-30 |
| boundary | R6 | ✅ covered | AC-39 (threshold equality, entry price 0) |
| adjacency | R6 | ✅ covered | AC-40 (anti-rug + routine exit) |
| empty | R6 | ✅ covered | AC-42 (zero held positions leaks nothing) |
| ordering | R6 | ✅ covered | AC-43 (rug log during disconnect) |
| precision | R6 | ✅ covered | AC-37 (round down), AC-39 (0/6/9/18 decimals) |
| adjacency | R7 | ✅ covered | AC-48 (multi-finding commit cites all) |
| empty | R7 | ✅ covered | AC-47 (card-less entry call) |
| ordering | R7 | ✅ covered | AC-45 (ruling before fix) |
| adjacency | R8 | ✅ covered | AC-51 (rails before replays) |
| empty | R8 | ✅ covered | AC-52 (missing fork URL fails loud) |
| ordering | R8 | ✅ covered | AC-51, AC-54 |
| idempotency (added) | R8 | ✅ covered | AC-53 (pinned block, same result) |
| adjacency | R9 | ✅ covered | AC-56 (WAL contents, verified backup) |
| empty | R9 | ⛔ dismissed | Only the real database copy is used; there is no empty-input case |
| ordering | R9 | ✅ covered | AC-57 (second migration a no-op; older build refuses) |
| adjacency | R10 | ✅ covered | AC-62 (`.env.example` sync) |
| empty | R10 | ✅ covered | AC-61 (missing key fails by name) |
| ordering | R10 | ✅ covered | AC-60 (after last behavior commit) |
| boundary | R11 | ✅ covered | AC-63 (floor 22), AC-64 (ratchet) |
| adjacency | R11 | ✅ covered | AC-64 (new locked sites) |
| empty | R11 | ⛔ dismissed | The census always has sites; it cannot be empty |
| ordering | R11 | ⛔ dismissed | The census is a count over a set; order has no effect |
| precision | R11 | ⛔ dismissed | An integer count; no rounding or overflow |
| unclassified | R12 | ✅ covered | AC-65 (return, throw, kill and restart) |
| empty | R13 | ✅ covered | AC-67 (Telegram unset; URL with no key) |
| encoding | R13 | ✅ covered | AC-66 (path, query, userinfo, percent-encoded) |

## Prohibitions (must-NOT)

**Coverage:** 8/8 applicable prohibitions resolved · 0 unresolved

| Prohibition (must-NOT statement) | Requirement | Status | Verification / Reason |
|----------------------------------|-------------|--------|------------------------|
| MUST NOT weaken or delete a triage test or recording to reach GREEN | R2, R7 | resolved | test: R2 revert proof (restored bug turns the test RED) + `check:commits` and `check:recordings-compared` (AC-68) |
| MUST NOT add a flag or runtime switch that restores old behavior | R4, R5, R6 | resolved | judgment: the R2 fresh-agent review of each fix; env-matrix snapshot shows any new key (AC-69) |
| MUST NOT sign outside `withNonceLock`; priority lane must not bypass the lock | R4, R11 | resolved | test: `npm run check:census` (AC-70) |
| MUST NOT change risk defaults, anti-rug live state or other trading behavior without cited IDs | R7 | resolved | test: `check:commits`, recordings, env snapshot (AC-71) |
| MUST NOT close an S0/S1 NOT-A-BUG without an operator ruling | R1 | resolved | test: Phase 24 register check refuses it (AC-72) |
| MUST NOT write to a live network (bot boot, transaction, deploy, relay call, real Telegram send) | R8, R10 | resolved | test: rails counters and `verify-prod-untouched` on test and fork runs; judgment: the operator runs only `npm run preflight` (AC-73) |
| MUST NOT open the live `data/bot.db` for writing | R9 | resolved | test: `verify-prod-untouched` checksum and mtime (AC-74) |
| MUST NOT expose an API key or token in logs, Telegram or the transcript during the operator step | R10, R13 | resolved | test: R13 redaction test (AC-66, AC-75) |

Canon referrals, not minted here: log-injection and general secret-handling hygiene beyond R13 are owned by `/gsd-secure-phase` and OD-57 (Phase 29).

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes                                                        |
|--------------------|-------|------|--------|--------------------------------------------------------------|
| Goal Clarity       | 0.90  | 0.75 | ✓      | Frozen 107-entry population with a closed set of end states  |
| Boundary Clarity   | 0.90  | 0.70 | ✓      | Card-sibling rule, either-phase cards, fork and secrets settled |
| Constraint Clarity | 0.80  | 0.65 | ✓      | Rails, layout freeze, fork ordering, Node pin                |
| Acceptance Criteria| 0.85  | 0.70 | ✓      | 75 pass/fail criteria, 8 negative                            |
| **Ambiguity**      | 0.13  | ≤0.20| ✓      |                                                              |

Card rulings (45 cards) are deliberately left to discuss-phase. Criteria that depend on them (AC-31 `''`, AC-32, AC-36, AC-40, AC-41) are written against "the recorded ruling" and are bounded by the locked R4–R6 outcomes.

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1 | Researcher | Fix the 35 S2–S4 findings that share a Phase 24 card? | Yes: each ruling is applied once to all the code it covers, before Phase 27 moves files |
| 1 | Researcher | Where does fork work run, given no real fork run has happened? | All into Phase 24: UFV-01..09 and the OD-14 replay (changes the 23-16 "fork questions go to Phase 25" ruling) |
| 1 | Researcher | Where are the ~41 cards ruled? | discuss-phase. REQUIREMENTS.md outcomes are locked, and cards choose only among options that meet them |
| 2 | Simplifier | Include the candidates, the card-less linked findings and the temp copy? | All three. Candidates are triaged first, and the temp copy is registered |
| 2 | Simplifier | What counts as the independent re-run of a proof? | A revert script, re-run by an agent that didn't write the fixes, in a clean checkout, at every wave gate |
| 3 | Boundary Keeper | What do card-less `behavior:` commits cite? | A card only if the fix has real alternatives (discuss-phase decides); otherwise the finding ID |
| 3 | Boundary Keeper | Proof needed for database changes? | Also run on a copy of the real `bot.db` from the SAFE-01 backup |
| 3 | Boundary Keeper | How to check the stricter rules against the real `.env`? | Operator `npm run preflight` step at phase end, plus `.env.example` updates |
| Probe | Edge / must-NOT | Accept the edge resolutions and the 7 prohibitions? | Accepted as proposed |
| Probe | Failure Analyst | Secrets leak during the operator preflight step (AUD-DB-009/010) | Fix both in Phase 24 before the step; OD-57's audit and rotation stay in Phase 29 |
| Probe | Boundary Keeper | Cards marked "Phase 24 or Phase 29" (OD-31/32/33/69) | All 5 findings join Phase 24 |

---

*Phase: 24-capital-safety-fixes*
*Spec created: 2026-11-13*
*Next step: /gsd-discuss-phase 24 — card rulings wave by wave, the card-less "alternatives?" calls, and implementation decisions*
