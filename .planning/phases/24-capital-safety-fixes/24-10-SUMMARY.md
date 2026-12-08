---
phase: 24-capital-safety-fixes
plan: 10
subsystem: buy-path
tags: [buy-intents, write-ahead, boot-reconciliation, shutdown-drain, chain-truth, claim, risk-reservation, exit-monitor, sqlite]
requires:
  - phase: 24-09
    provides: wei units, buy gas, position_token_units, buy_trade_id (schema 11), status lifecycle, recordBuyGas
  - phase: 24-06
    provides: registerShutdownDrain and the one-time controlled shutdown; boot order
  - phase: 24-05
    provides: nonce lock (NONCE_LOCK_PREEMPTED, priority lane), bounded waits, inclusion reconciliation
provides:
  - schema 12 buy_intents (write-ahead intent row, created_block, signed_hashes with validity windows)
  - onSigned hook in every strategy before any send; reconcileBuyIntents at boot; in-flight-buys shutdown drain
  - chain-truth outcome routine after any post-submit error; PositionRef (trade or intent identity) through every exit link
  - one recording transaction (trades row, intent link, buy gas, LP baseline); every link by the inserted row id
  - anti-rug resume re-baselines an open position with no LP baseline
  - chain:token claim before the first await and an in-lock re-check; HTTP poller in-flight guard and per-tick dedupe
  - reserveRiskBudget / releaseRiskBudget / riskCountedInputs; the reservation -> intent -> trade hand-over
  - exit monitors kept per position
affects: [24-11, 24-12, 24-13, 24-15, 24-17, 24-19]
actuals:
  tokens: 448171
  tasks: 8
  commits: 29
plan_head_before: cabe054c358e77715fb9f946a44a0de2f821d4ba
plan_head_after: 83f76427cbfd5f970acd751111268a4c9c610531
tech-stack:
  added: []
  patterns:
    - "Write-ahead intent row inside the nonce lock, each signed hash recorded before its send"
    - "Chain-read first, then one SQLite transaction for the rows a kill must not separate"
    - "Synchronous claim and reservation before a handler's first await, released by the exported wrapper's finally"
key-files:
  created:
    - src/utils/positionRef.ts
    - test/realpath/buyIntentKillPoints.test.ts
    - test/realpath/buyShutdownDrain.test.ts
    - test/realpath/buyClaim.test.ts
    - test/realpath/fixtures/buyKillChild.ts
    - test/realpath/fixtures/buyKillParent.ts
    - test/realpath/triage/AUD-BUY-020.test.ts
    - test/realpath/triage/AUD-ANTIRUG-027.test.ts
    - .planning/phases/24-capital-safety-fixes/r9/schema-v12.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/ (8 records)
  modified:
    - src/bot.ts
    - src/utils/db.ts
    - src/utils/dbSchema.ts
    - src/riskManager.ts
    - src/exitEngine.ts
    - src/utils/exitManager.ts
    - src/anti-rug/detector.ts
    - src/anti-rug/exitTrigger.ts
    - src/anti-rug/lpBaseline.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/utils/mevStrategies/passthrough.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/types.ts
    - scripts/check-real-db-migration.ts
    - scripts/red-proof-conversions.ts
key-decisions:
  - "D-66 recorded (AUD-ANTIRUG-027 joins Phase 24, wave B, card OD-27, ruling D-12) and fixed in 24-10 in two consecutive commits"
  - "The exit_state seed stays in startExitMonitor's own transaction right after the row; the row, its intent link, its buy gas and its LP baseline are one transaction (D-12 'where possible')"
  - "The in-memory chain:token claim is always released when its handler returns; the trades row or the unresolved intent row holds the token from then on (no leaked claim)"
  - "A buy in flight also holds its chain's snipe cooldown (AUD-BUY-010 names the cooldown with the caps)"
  - "Exit monitors are kept per position; whole-balance exits still clear every monitor of the token"
requirements-completed: [CAP-01, CAP-04, CAP-14]
coverage:
  - id: D1
    description: "synchronous=FULL (AUD-DB-021)"
    requirement: CAP-14
    verification:
      - { kind: integration, ref: "test/realpath/triage/AUD-DB-004.test.ts#synchronous-normal", status: pass }
      - { kind: other, ref: "revert-proof.ts --validate proofs/wave-B/AUD-DB-021.json (PROOF VALID provedAt=1ec9015)", status: pass }
    human_judgment: false
  - id: D2
    description: "Write-ahead buy intent, boot reconciliation and shutdown drain; four kill points never leave an untracked landed buy (AUD-DB-004, AC-33)"
    requirement: CAP-14
    verification:
      - { kind: integration, ref: "test/realpath/buyIntentKillPoints.test.ts", status: pass }
      - { kind: integration, ref: "test/realpath/buyShutdownDrain.test.ts", status: pass }
      - { kind: other, ref: "revert-proof.ts --validate proofs/wave-B/AUD-DB-004.json (PROOF VALID provedAt=04ac4ab)", status: pass }
    human_judgment: false
  - id: D3
    description: "Chain-truth outcome after any post-submit error, V2 and V3, transient and persistent SQLite faults (AUD-BUY-002, AC-27)"
    requirement: CAP-01
    verification:
      - { kind: integration, ref: "test/realpath/triage/AUD-BUY-002.test.ts (12 claims)", status: pass }
      - { kind: other, ref: "revert-proof.ts --validate proofs/wave-B/AUD-BUY-002.json (PROOF VALID provedAt=5bcfc9b)", status: pass }
    human_judgment: false
  - id: D4
    description: "Inserted-id links and one recording transaction (AUD-BUY-020); restart re-baseline of a position with no LP baseline (AUD-ANTIRUG-027, D-66)"
    requirement: CAP-14
    verification:
      - { kind: integration, ref: "test/realpath/triage/AUD-BUY-020.test.ts", status: pass }
      - { kind: integration, ref: "test/realpath/triage/AUD-ANTIRUG-027.test.ts", status: pass }
      - { kind: other, ref: "proofs/wave-B/AUD-BUY-020.json and AUD-ANTIRUG-027.json PROOF VALID", status: pass }
    human_judgment: false
  - id: D5
    description: "One submission per chain:token whatever detects it (AUD-BUY-004, AC-29, TH-BUY-10)"
    requirement: CAP-04
    verification:
      - { kind: integration, ref: "test/realpath/buyClaim.test.ts (AC-29 cases)", status: pass }
      - { kind: other, ref: "proofs/wave-B/AUD-BUY-004.json PROOF VALID provedAt=b590525", status: pass }
    human_judgment: false
  - id: D6
    description: "Risk budget reserved before the first await; caps never exceeded by concurrent buys (AUD-BUY-010, AC-30)"
    requirement: CAP-04
    verification:
      - { kind: integration, ref: "test/realpath/buyClaim.test.ts (AC-30 cases)", status: pass }
      - { kind: other, ref: "proofs/wave-B/AUD-BUY-010.json PROOF VALID provedAt=db0cb85", status: pass }
    human_judgment: false
  - id: D7
    description: "One exit monitor per trade (AUD-EXIT-018)"
    verification:
      - { kind: integration, ref: "test/realpath/triage/AUD-EXIT-018.test.ts", status: pass }
      - { kind: other, ref: "proofs/wave-B/AUD-EXIT-018.json PROOF VALID provedAt=0c73b98", status: pass }
    human_judgment: false
duration: 6h07m (wall, four agents)
completed: 2026-11-17
status: complete
---

# Phase 24 Plan 10: Buy records and exclusivity Summary

**Every landed buy is durable, tracked and exclusive: a write-ahead intent row with every signed hash recorded before its send, boot reconciliation from chain truth and a shutdown drain (four kill points), a chain-truth outcome after any post-submit error under a trade or intent identity, one recording transaction linked by the inserted row id, a restart re-baseline for positions without an LP baseline, a synchronous chain:token claim and risk reservation before the first await, and one exit monitor per trade; nine findings closed with valid proofs.**

## Performance

- **Duration:** 6h07m wall (four agents: Tasks 1-3, Task 3 finish, Task 4 + D-66 + Task 5 RED, Task 5 fix to the end)
- **Started:** 2026-11-17T01:43:34Z
- **Completed:** 2026-11-17T07:50:27Z
- **Tasks:** 8 of 8
- **Files modified:** 123 (18 under src/ and scripts/)

## Accomplishments

- AUD-DB-021: the database runs synchronous=FULL.
- AUD-DB-004 (S1): schema 12 `buy_intents`; each buy inserts its intent inside the nonce lock before the strategy runs; every strategy reports each signed hash with its validity window to `onSigned` before any send; `reconcileBuyIntents` runs at boot before the exit resume (receipts, the wallet nonce, balances, the nonce-identity scan; never `landed-not-ours` from a missing receipt); in-flight buys are drained at the first shutdown signal. Proven at KP1, KP2, KP3, KP3-late, KP3-receipt-lag (held and zero balance), KP4, V3-KP2, V3-KP3 and KP-refused in railed children.
- AUD-BUY-002 (S1): any throw after the intent is signed goes to one outcome routine that decides from chain truth; a landed buy is always recorded and armed (V2 and V3), under its intent identity (`PositionRef`) with in-memory exit state and LP baseline while its trades row cannot be written, rebound atomically once it can; a position that closes before its row gets `sold` records live or at boot (`selectClosedBeforeRowIntents`).
- AUD-BUY-020: every later link uses the id the trades insert returned; `getTradeIdForPendingToken` is gone from src/bot.ts; the trades row, its intent link, its buy gas and its LP baseline are written in one transaction on the V2 snipe, the V3 snipe, the deliberate buy and the chain-truth recovery.
- AUD-ANTIRUG-027 (D-66): the kill window between the row and the LP baseline is gone (same transaction), and the anti-rug resume re-baselines and registers an open position with no `lp_baseline` row with one alert, or alerts loudly and retries each block when the read fails.
- AUD-BUY-004 (S1): a synchronous chain:token claim before the first await, a re-check of the token's row and unresolved intents inside the nonce lock, and HTTP pollers that skip an overlapping tick and dispatch a pair once per tick.
- AUD-BUY-010 (S1): `reserveRiskBudget` reserves the slot and exposure before the first await; the reservation is handed to the intent row at its insert; `canSnipe` counts reservations and unresolved intents beside the trades rows; a buy in flight holds its chain's cooldown.
- AUD-EXIT-018: exit monitors are kept per position, so a second open trade of a token no longer replaces the first trade's monitor.

## Task Commits

| Task | Commit | Type | What |
|------|--------|------|------|
| 1 | 1ec9015 | behavior | synchronous=FULL, Fixes: AUD-DB-021 |
| 1 | d697e03 | docs | R2 proof AUD-DB-021 |
| 2 | 2727fde | refactor | schema 12 buy_intents and statements, no caller |
| 2 | 21b4cf7 | docs | R9 schema v12 (pass) |
| 3 | d24ba65 | refactor | onSigned hook in the three strategies (no caller) |
| 3 | a74c79e | test | harness FakeNode.hideReceipt (additive, self-tested) |
| 3 | 04ac4ab | behavior | intent write path, boot reconciliation, shutdown drain, Fixes: AUD-DB-004 |
| 3 | 4d80aea | docs | R2 proof AUD-DB-004 |
| 3 | b33641b | docs | ledger re-audit row for dbSchema.ts |
| 3 | fe94b39 | docs | register AUD-ANTIRUG-027 (S2) |
| D-66 | f33f1bf | docs | ruling D-66, population addition (wave B, OD-27, D-12) |
| 4 | 1a5193a | test | AUD-BUY-002 RED, twelve claims |
| 4 | 971b30f | docs | AUD-BUY-002 confirmed --phase 24 |
| 4 | 9a212ca | behavior | outcome routine, PositionRef, intent identity, closed-before-row, Fixes: AUD-BUY-002 |
| 4 | 9405f46 | behavior | never-sent is zero spend; lock hold only after a send, Fixes: AUD-BUY-002 |
| 4 | 5bcfc9b | behavior | in flight until recorded and first armed, Fixes: AUD-BUY-002 |
| 4 | 2ee01e9 | docs | R2 proof AUD-BUY-002 |
| 5 | 7db5fe3 | test | AUD-BUY-020 and AUD-ANTIRUG-027 RED |
| 5 | ac982a0 | docs | both confirmed --phase 24 |
| 5 | a6baa0e | behavior | one recording transaction, inserted-id links, Fixes: AUD-BUY-020, AUD-ANTIRUG-027 |
| 5 | dff948a | behavior | restart re-baseline backstop, Fixes: AUD-ANTIRUG-027 |
| 5 | 738c06c | docs | R2 proof AUD-BUY-020 |
| 5 | c64690c | docs | R2 proof AUD-ANTIRUG-027 |
| 6 | b590525 | behavior | claim, in-lock re-check, poller guard, buyClaim.test.ts, Fixes: AUD-BUY-004 |
| 6 | 458b5a9 | docs | R2 proof AUD-BUY-004 |
| 7 | db0cb85 | behavior | risk reservation, hand-over, in-flight cooldown, Fixes: AUD-BUY-010 |
| 7 | 2fd9c62 | docs | R2 proof AUD-BUY-010 |
| 8 | 0c73b98 | behavior | exit monitors per position, Fixes: AUD-EXIT-018 |
| 8 | 83f7642 | docs | R2 proof AUD-EXIT-018 |

**Plan metadata:** this SUMMARY's commit, then the STATE/ROADMAP commit.

## Proof results (each at its own last fix commit, D-56, D-61 author records in proofs/wave-B/)

| Finding | Fix commits | provedAt | Result |
|---------|-------------|----------|--------|
| AUD-DB-021 | 1ec9015 | 1ec9015 | PROOF VALID: RED x2 [synchronous-normal], GREEN x2 |
| AUD-DB-004 | 04ac4ab | 04ac4ab | PROOF VALID: RED x2 [kp3-landed-buy-untracked, v3-kp3-landed-buy-untracked, kp3-late-landing-untracked, kp3-receipt-lag-buy-dropped, row-written-after-submit], GREEN x2 5/5 |
| AUD-BUY-002 | 9a212ca, 9405f46, 5bcfc9b | 5bcfc9b | PROOF VALID: RED x2 all 12 claims, GREEN x2 12/12 |
| AUD-BUY-020 | a6baa0e | a6baa0e | PROOF VALID: RED x2 [link-by-latest-pending-row], GREEN x2 1/1 |
| AUD-ANTIRUG-027 | a6baa0e, dff948a | dff948a | PROOF VALID: RED x2 [kill-window-position-unregistered, restart-no-baseline-skipped-silently], GREEN x2 2/2 |
| AUD-BUY-004 | b590525 | b590525 | PROOF VALID: RED x2 [double-buy-same-token], GREEN x2 1/1 |
| AUD-BUY-010 | db0cb85 | db0cb85 | PROOF VALID: RED x2 [max-open-positions-overspent], GREEN x2 1/1 |
| AUD-EXIT-018 | 0c73b98 | 0c73b98 | PROOF VALID: RED x2 [second-trade-replaces-first-monitor], GREEN x2 1/1 |

All eight records re-validated at 83f7642 (`revert-proof.ts --validate`, PROOF VALID each).

## Flip gates (one per task, D-61)

| Task | --since | Result | Run |
|------|---------|--------|-----|
| 1 | cabe054 | FLIPS OK named=AUD-DB-021, 105 files | vpu-20261117T014644-10092-239045 |
| 2 (refactor) | d697e03 | named= flipped=, 106 files | vpu-20261117T020110-21524-c5b608 |
| 3 refactor | 21b4cf7 | named= flipped=, 107 files | vpu-20261117T021416-5644-117d3a |
| 3 | 21b4cf7 | FLIPS OK named=AUD-DB-004, 110 files | vpu-20261117T032459-23088-6a965a |
| 4 | fe94b39 | FLIPS OK named=AUD-BUY-002, 110 files (the first run at 9a212ca failed AUD-TX-008, fixed by 9405f46) | vpu-20261117T051221-22544-0e65d9 |
| 5 | 2ee01e9 | FLIPS OK named=AUD-ANTIRUG-027,AUD-BUY-020, 112 files | vpu-20261117T061609-7528-ca6cc0 |
| 6 | c64690c | FLIPS OK named=AUD-BUY-004, 113 files | vpu-20261117T064526-11780-3a2b29 |
| 7 | 458b5a9 | FLIPS OK named=AUD-BUY-010, 113 files | vpu-20261117T071737-19588-605366 |
| 8 | 2fd9c62 | FLIPS OK named=AUD-EXIT-018, 113 files | vpu-20261117T072951-9056-05da56 |

Every flip gate: verdict untouched, child exit 0, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0, nothing flipped unnamed.

## End gate (one full railed run, D-61 (e))

`bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/p10/gate-A` at 83f7642 (the last code commit is 0c73b98; only a proof record followed it):
- GATE_FAIL=0; GATE-RESULT.json verdict pass, head 83f76427cbfd5f970acd751111268a4c9c610531.
- 271 test files, 1988/1988 passed (unit 1144, integration 267, realpath 577), 0 failed, 0 skipped; no "Vitest caught" and no unhandled error in any log.
- verify-prod-untouched: verdict untouched, child exit 0, manifest equal, ledger ok, run vpu-20261117T074204-15876-e2a00a, nonLoopbackAllowed 0, telegramAllowed 0.
- tsc root, bot and dashboard clean; check-recordings-compared ok; both mock gates ok; census ok (25 sites, floor 24, 0 problems); red-proof-conversions --check-manifest ok; check-commit-taxonomy ok; check.ts --stage triage PASS; --stage phase24 --through-wave A PASS fail=0 pending=67; src, scripts, dashboard clean.
- Also at 83f7642: check.ts --stage partial PASS, --stage consolidation PASS.

## RED runs (cases committed inside their fix commit, protocol section 3 step 4)

- Kill points and drain (Task 3, on a74c79e with the new files copied in; p10/red-summary.txt): KP1 passes (nothing broadcast either way); KP2 "expected [] to have a length of 1" (no intent row); the four claims fail on their labels with trackedPositions 0; zero-balance "expected 0 to be 2"; KP4 "expected [] to match object [{ state: 'landed', trade_id: 1 }]"; V3-KP2 no intent; KP-refused fault.fired 0 (no intent row ever exists); drain { tradeRow: null, intent: null }, the database closed 3 ms after the signal.
- buyClaim AC-29 (Task 6, on c64690c): WS + HTTP entries { detected 2, claimed 0 }; V2 + V3 v3PassedEntry true; alpha drop landed 2; lowercase landed 2; unresolved intent submitted 1 (with and without restart); poller tick held parkedWhileHeld 4; same pair twice dispatches 2. The two-chain case passes before and after (two buys either way, a boundary case).
- buyClaim AC-30 (Task 7, on 458b5a9): the three cap cases landed 2 with no refusal; hand-over and refused-before-sign "riskCountedInputs is not a function" (mechanisms the fix creates: their REDs are the named mutations below).

## Named-mutation REDs (applied, run, reverted)

- Task 3 (d24ba65 refactor): "hook runs after the send" fails 2/3 strategy cases.
- Task 4: M1 "boot reconciliation reads only selectUnresolvedIntents" fails the in-process closed-before-row case; M2 "a genuine close under an intent reference leaves the pending-row retry running" fails v2-db-write-error-persistent-sold-before-row (pendingRows 1).
- Task 5: "the restart re-baseline gives up after the first failed read" fails the re-baseline plain case (no registration within 200 s virtual). red-proof-bot-wiring on a6baa0e's content: RED-PROOF-BOT-WIRING-OK mutants 7 control 10.
- Task 6: "poller guard removed" -> parkedWhileHeld 4 (not 1); "per-tick dedupe removed" -> dispatches 2 (not 1).
- Task 7: "the reservation is not handed over at the intent insert" fails the hand-over case; "leave a never-signed intent claimed" fails refused-before-sign (the claimed intent keeps holding the token); "the cooldown ignores buys in flight" fails the cooldown case; "the claim is not released after a preempted buy" fails the preempted case (the later event is skipped).

## onSigned call sites (Task 3 refactor, d24ba65)

- src/utils/mevStrategies/flashbots.ts: after signBundle, before the simulation, sendBundle and the fan-out: `{ hash: keccak256(signedBundle[0]), nonce, lastTargetBlock }`.
- src/utils/mevStrategies/passthrough.ts: a sign-then-broadcast branch, used only when `broadcast.onSigned` is set (27 unit/integration mock wallets offer only sendTransaction).
- src/utils/mevStrategies/bloxroute.ts: after the local sign, before the simulation and the relay.
- BroadcastHandle.sendStarted (types.ts) is set right before each strategy's first network send (Task 4).

## One owner of each state change (24-05 hand-off)

The snipe handler's onFinality reorg repair (24-05) and AUD-TX-031's deliberate-buy repair act on the trades row by id; the intent is resolved only by submitBuyTx (refused-before-sign), insertTradeAndLinkIntent (landed, in the row's transaction), the outcome routine (never-sent, or chain truth) and decideIntent (boot and per-block watch). The reorged-out buy repair leaves its intent landed (the trades row is what it repairs).

## D-13 claim and reservation release on NONCE_LOCK_PREEMPTED (24-05 hand-off)

A preempted buy that never reached its intent releases its reservation and claim in the exported handler's finally. One that did (the usual case) handed its reservation to the intent; its outcome routine resolves the intent not-landed once its window passed (it stops counting) and the finally releases the claim. Proven by the buyClaim preempted case (the AUD-TX-003 shape): B's intent not-landed, only A counted, a later event for B passes its claim and gates.

## Decisions Made

- D-66 (operator, 2026-11-16) recorded verbatim in 24-CONTEXT.md and reviews/ANTIRUG027-REVIEW-01.json; AUD-ANTIRUG-027 added to the population on card OD-27, ruling D-12, wave B: OD-27 is the card whose D-12 part is "the post-buy writes go in one transaction", the fix D-66 names, and it holds AUD-BUY-020 (OD-18 holds the intent row and drain, which this window is not about).
- The exit_state seed is not in the row's transaction: moving the balanceOf read and the entry quote before the row would turn a balanceOf failure after a landed buy from "recorded, then armed" into a chain-truth recovery, which AUD-BUY-002's converted balanceOf claims and counterparts pin; a missing exit_state row is rebuilt by the resume. The parts a kill must not separate (row, intent link, LP baseline, buy gas) are together.
- The shared arming takes the LP snapshot itself once more when the read before the row failed (a second chance after an RPC blip); the deliberate buy also uses the one transaction (insertTradeInTransaction) though D-66 named the snipe paths; 24-13 moves it onto the intent path.
- The in-memory claim is always released when its handler returns: the trades row or the unresolved intent row then holds the token, read by the pre-await isTokenSniped check and the in-lock refuseIfTokenHeld (the plan kept the claim after a recorded buy or an open intent; a kept claim would block the token until a restart once the intent resolved, T-24-11009). The deliberate buy is not claimed (no snipe handler; 24-13).
- A buy in flight holds its chain's snipe cooldown: AUD-BUY-010's title and test header name the cooldown with the caps, and the cooldown is stamped only at submission.
- Exit monitors are per position; whole-balance exits (full sell, anti-rug, dashboard) still clear every monitor of the token, consistent with what they sell.
- Registered positions keep a read-only tradeId beside the new position reference (src/utils/positionRef.ts): sixteen realpath files read it, including converted fixedBug assertions, whose edit would need wave-gate assertion-edit reviews.

## Deviations from Plan

### Auto-fixed and structural

1. **[Rule 3] AUD-DB-004 as ONE behavior commit** (04ac4ab) instead of up to three: row-written-after-submit flips with the write path, the kill-point claims need the reconciliation, the drain test needs the drain; "the commit that completes the claims". Adjacency (AC-14) trivially holds.
2. **[Rule 3] KP-refused uses a build error** (eth_estimateGas after the intent row) rather than "the fee data makes the strategy refuse": the strategy reads the base fee from the block, which FakeNode cannot change mid-run, and D-17's ceilings come in 24-12.
3. **[Rule 2] Drain scope:** a buy stays in flight until recorded AND armed (and, after a throw, until its outcome is recorded and first armed, 5bcfc9b), so a graceful stop never closes the database between the trades row and exit_state / lp_baseline.
4. **[Rule 1] AUD-BUY-002 in three consecutive fix commits** (9a212ca, 9405f46, 5bcfc9b): the flip gate caught an AUD-TX-008 regression (sendStarted), and the first proof caught a setup assertion placed before its claim's marker.
5. **KP-closed-before-row is in-process** in AUD-BUY-002.test.ts (a plain case: the persistent fault holds, the stop-loss sell lands and closes the position under its intent identity, the graph is replaced on the same database file, the fault dropped, the real reconcileBuyIntents writes one sold buy row and its linked sell row, no pending row, the intent's trade_id set, not counted, no landed-not-ours; a second boot writes nothing), not a railed child killed by SIGKILL: the child runs on real time and the parent's sell-path helpers are fake-clock. The database state a kill leaves is the same (better-sqlite3 commits synchronously). Open item: a railed-child variant in its own test commit with M1's RED.
6. **Task 5 exit_state seed** outside the row's transaction (see Decisions).
7. **Task 6 claim always released** and the deliberate buy not claimed (see Decisions).
8. **Task 6/7 harness limits:** the harness hosts one chain and one DEX type's pool per scenario and two tokens per chain (the scenario's and secondLaunch's), so: the two-chain case renames the eth context `base` (the claim key and in-lock re-checks are by chain name); the V2 + V3 case measures that the V3 handler is refused at its entry; AC-30's caps run with k = 1 (two concurrent launches at a cap of one), not k = 2.
9. **Task 7 order change:** the risk gate now runs before the known-bad lookup (V2) and before the liquidity wait (V3): D-13 requires the reservation before the first await.
10. **Task 7 cooldown** also fixed (see Decisions); test/realpath/ordering/sameBlock.test.ts turns the cooldown off (two launches in one block now get one buy with it on; its subject is their order), and buyClaim's two unresolved-intent cases turn it off so the in-lock re-check, not the cooldown, refuses.
11. **Task 8 scope:** per-trade monitors close the claim; "teardown of one trade never marks another trade's row sold; partial amounts from the trade's own record": partial sells already use the position's own state; a full sell sells the token's whole balance, so marking the token's rows sold is what it did. Selling one trade's share only is a separate design (per-trade sell amounts), not this finding's claim. Noted for the orchestrator.

### Test adaptations (each cited in its commit body)

- Task 3: db mocks gain the intent statements and `ctx.httpProvider.getBlockNumber` (killswitchCheckpoints, v2/v3HoneypotIntegration, anti-rug/botWiring, snipeFailClean, inclusionReconciliation); harnessCapture pin inTransaction false -> true; 20 recordings re-recorded; AUD-DB-004 removed from 18 SUSPECT tags.
- Task 4: a TS-AST codemod wrapping trade ids as `{ kind: 'trade', tradeId }` in 13 unit/integration files plus hand edits; red-proof-conversions find texts (3); fork antiRugDetector/exitStatePersistence.
- Task 5: AUD-ANTIRUG-008 setup fault fires twice; ordering/boot ARM_STEPS new order plus the in-transaction check; KP4 kill moved to the balanceOf read after the row and now asserts anti-rug re-armed (stricter); recordingsGuard AC-23 row time; botWiring Tests 22-25; mocks in 7 unit/integration files; 18 recordings re-recorded; WIRING_MUTANTS find texts and expected sets (v2-exit-monitor-last +24, v3-arm-order -25).
- Task 6: selectUnresolvedIntents in 5 db mocks.
- Task 7: reserveRiskBudget / releaseRiskBudget in 7 riskManager mocks (forwarding to each file's canSnipe stub); selectUnresolvedIntents in riskManager.test.ts; sameBlock cooldown off.

**Total deviations:** 11 (structural and scope, each justified above). **Impact:** all within the plan's rulings; no rail file, rail allow-list or harness behaviour changed (the one harness addition, hideReceipt, is additive and self-tested in its own commit).

## New finding registered

- **AUD-ANTIRUG-027 (S2, STRAND; fe94b39; standing instruction "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading"):** after a hard kill between a buy's trades row and its LP-baseline snapshot, the restart's anti-rug resume skipped the position silently (INNER JOIN on lp_baseline). Ruled into Phase 24 by D-66 and fixed here (a6baa0e, dff948a).

## Observations for the orchestrator (no severity change made)

- Teardown-induced unhandled rejection, diagnosed: when a realpath test ends while ethers' own eth_subscribe for a just-registered filter is in flight, the harness's dispose destroys the WebSocket provider and ethers rejects that request unhandled. The new AUD-ANTIRUG-027 plain case waits for the pair subscription before teardown; other tests already settle (Phase 23 lesson).
- ethers' 250 ms identical-request cache answered an identical retried eth_estimateGas with the cached injected error in the refused-before-sign case; the test steps past it (no production effect: an identical request within 250 ms is the same request).
- Per-trade sell amounts for two open trades of one token (Task 8 scope note).

## Harness limits relied on

- AUD-BUY-016 (every landed buy uses eth V2 or V3; base/Arbitrum V2 not used).
- AUD-TESTI-034 (a restart winds the fake clock back): restarted kill-point boots set the system time forward.
- AUD-TX-028 is fixed (24-06), so held provider reads no longer stall a chain; the races still hold the relay's eth_callBundle (not a provider read).
- AUD-ANTIRUG-025 is fixed (24-07): restarts re-arm anti-rug.

## Timing (full end-gate run)

Every test of this plan runs well under half its limit: the slowest new one is the hand-over case, 7.3 s against its 120 s limit; KP4 9.1 s and KP1 16.0 s against 240 s; every other buyClaim case under 2 s. Kill points as a file about 51 s alone; the drain about 7.5 s (limit 180 s).

## Repeatability (AC-10)

The plan's new or converted realpath files (buyClaim, buyIntentKillPoints, buyShutdownDrain, AUD-DB-004, AUD-BUY-002, AUD-BUY-020, AUD-ANTIRUG-027, AUD-BUY-004, AUD-BUY-010, AUD-EXIT-018) ran three times with the JSON reporter: 50 tests each run, all passed, identical title and status sets.

## Issues Encountered

- Command runs moved to the background by the harness after 180 s (twice); each was waited for to completion with no other run started, and its result read in full.
- Bash heredocs mangled backslash and backtick text twice; the affected edits were redone through Write-tool scripts and every edit was checked by a test run.

## User Setup Required

None.

## Next Phase Readiness

- 24-11 onward: the buy handlers now claim, reserve and record through `claimBuy`, `reserveRiskBudget`, `submitBuyTx` (intent, in-lock re-checks, hand-over) and `writeLandedBuy`; a new gate belongs before or after the reservation by whether it is synchronous.
- 24-12: the `preempted-by-antirug` resolution reason and the `takeover` hash tag are reserved in the intent vocabulary; the takeover rule itself lands there.
- 24-13: the deliberate buy keeps `recordAndArmDeliberateBuy` (one transaction, inserted id) and has no intent row or claim yet.
- 24-15 (Wave B gate): validate the eight records in proofs/wave-B/ (plus the earlier 24-09 ones).

## Self-Check: PASSED

- Files: src/utils/positionRef.ts, test/realpath/buyClaim.test.ts, test/realpath/buyIntentKillPoints.test.ts, test/realpath/buyShutdownDrain.test.ts, test/realpath/triage/AUD-BUY-020.test.ts, test/realpath/triage/AUD-ANTIRUG-027.test.ts and the eight proofs/wave-B records exist.
- Commits: all 29 commits of cabe054..83f7642 are ancestors of HEAD (git rev-list --count = 29).
- Acceptance: `grep -v '^\s*//' src/bot.ts | grep -c getTradeIdForPendingToken` = 0; src/riskManager.ts exports reserveRiskBudget and releaseRiskBudget; every converted test uses fixedBug with its closes-finding marker; registerShutdownDrain('in-flight-buys' and reconcileBuyIntents before resumeMultiChainMonitoring are in src/bot.ts.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-17*
