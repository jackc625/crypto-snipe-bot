---
phase: 24-capital-safety-fixes
plan: 13
subsystem: deliberate-buy
tags: [deliberate-buy, main-entry, parseArgs, intent-row, nonce-pin, d-24, d-25, d-26, d-57]
status: complete

requires:
  - phase: 24-06
    provides: "machine-wide process lock (D-07), runMain/observeStart startup escalation"
  - phase: 24-07
    provides: "AUD-ANTIRUG-025 fixed: a resume boot keeps its anti-rug subscription"
  - phase: 24-10
    provides: "buy intents (insertBuyIntent, appendIntentHash, decideIntent, watchIntent), claimBuy, reserveRiskBudget, writeLandedBuy with the inserted id"
  - phase: 24-11
    provides: "floorFromQuote and DeliberateBuyRefused on both deliberate legs"
  - phase: 24-12
    provides: "settleUnderLock (onSigned, priorHashes, lost-race, D-57/D-58 takeover), publicFeeOverrides"
provides:
  - "src/main.ts parseMainArgs: --deliberate-buy --chain --token --amount (node:util parseArgs strict, MAIN_BAD_ARGS), passed to startMultiChainBot after the lock, never stored"
  - "startMultiChainBot({ deliberateBuy }) -> runDeliberateBuy after the full boot: checkDeliberateBuyGuards (claim + forced reservation + guards), confirmDeliberateBuy (OVERRIDE <guard>, BUY <amount> <chain> <token>), executeDeliberateBuy; the bot keeps running"
  - "executeDeliberateBuy owns the D-12 intent path (in-lock re-check, intent row, onSigned on every attempt and the public settle, chain-truth outcome) and the signing-time guard re-check (DeliberateBuyAuthorization)"
  - "evaluateDeliberateBuyGuards and reserveRiskBudget({ force: true }) in src/riskManager.ts"
  - "the deliberate public leg pinned to the private attempts' nonce, their hashes as priorHashes (lost-race = the buy's own landing)"
  - "scripts/deliberate-buy.ts: thin launcher, signs nothing"
  - "test/realpath/harness/sentinelWalletMutex.ts withSentinelWalletMutex(fn)"
affects: [24-14, 24-15, 24-21]

actuals:
  tokens: 66911
  tasks: 3
  commits: 10
plan_head_before: 31c5f349200f22545beeb8d4721778e64063c9c0
plan_head_after: 5d9821dc6a5080129002eda332e9862841ee58ce

tech-stack:
  added: []
  patterns:
    - "A deliberate buy runs only inside the main bot, after the full boot; the instruction is command-line only"
    - "A launcher-driven real-path test: railed child with VITEST unset, inside withSentinelWalletMutex, bounded real-time waits that keep the chain moving"
    - "Startup-step functions are exported so in-process tests drive the exact step (no env or flag seam)"

key-files:
  created:
    - test/realpath/harness/sentinelWalletMutex.ts
    - test/realpath/triage/AUD-SCRIPTS-004.test.ts
    - test/realpath/triage/fixtures/deliberateLauncher.ts
    - test/unit/mainArgs.test.ts
  modified:
    - src/main.ts
    - src/bot.ts
    - src/riskManager.ts
    - src/utils/txManager.ts
    - scripts/deliberate-buy.ts
    - docs/operations/going-live.md
    - test/realpath/triage/AUD-BUY-001.test.ts
    - test/realpath/triage/AUD-BUY-030.test.ts
    - test/realpath/triage/AUD-TX-002.test.ts
    - test/realpath/triage/AUD-SCRIPTS-002.test.ts
    - test/realpath/triage/AUD-EXIT-018.test.ts
    - test/realpath/triage/AUD-BUY-020.test.ts
    - test/realpath/triage/fixtures/scriptsStatic.ts
    - test/unit/bot/noDoubleBuyReconcile.test.ts
    - test/unit/bot/deliberateBuyArmMonitoring.test.ts
    - test/unit/bot/deliberateBuyAffordability.test.ts
    - test/integration/anti-rug/botWiring.test.ts
    - .planning/audit/inputs/rails-test-edits.json
    - .planning/audit/ledger/BUY.json

key-decisions:
  - "D-70: the deliberate in-lock re-check refuses only an unresolved buy intent of the same chain:token; the plan's trades-row (sniped-state) refusal is NOT implemented and is returned to the operator (it changes what the deliberate buy may buy and removes the only path the converted AUD-EXIT-018 and AUD-BUY-020 tests use)"
  - "D-71: executeDeliberateBuy keeps returning the landed hash and keeps recording and arming the position itself (by the id its own insert returned), so every caller, direct test calls included, gets the same records and arming"
  - "D-72: withSentinelWalletMutex uses the processLock SQLite exclusive-lock mechanism directly, not acquireProcessLock (which pins its lock for the life of the process and has no release)"
  - "D-73: the breaker claim, the race cases, the full-cap and override cases, the authorization-mismatch case and the D-57 release case run in process through the startup step's own exported functions; the three other AUD-SCRIPTS-004 claims run through the launcher"
  - "D-74: the breaker case is its own claim, guard-changed-during-confirmation-breaker (one fixedBug per test)"
  - "D-75: the deliberate guard set includes the snipe cooldown (D-26 lists it); tests that call executeDeliberateBuy right after a snipe move past SNIPE_COOLDOWN_MS, or (AUD-BUY-020, clock stepped back) pass the operator's per-buy cooldown override as the authorization"

patterns-established:
  - "One deliberate-buy intent row per run; every hash of both legs appended before its send"
  - "A deliberate public leg's settle gets the private hashes at the pinned nonce as priorHashes"

requirements-completed: [CAP-01, CAP-17]

coverage:
  - id: D1
    description: "A deliberate buy runs inside the main bot, which keeps monitoring the position (exit monitor and anti-rug) after the buy (AUD-BUY-001, S0)"
    requirement: CAP-01
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-BUY-001.test.ts#monitor-dies-with-script"
        status: pass
      - kind: e2e
        ref: "test/realpath/triage/AUD-BUY-001.test.ts#anti-rug-dies-with-script"
        status: pass
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-B/AUD-BUY-001.json (PROOF VALID provedAt a833e59)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The deliberate buy runs the bot's guards, asks for the typed confirmation, allows a per-buy override, and re-checks the guards at signing time (AUD-SCRIPTS-004)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-SCRIPTS-004.test.ts (4 claims, 5 plain cases)"
        status: pass
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-B/AUD-SCRIPTS-004.json (PROOF VALID provedAt dbcf6b5)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The deliberate public leg is pinned to the private attempts' nonce; a late private landing is the one buy, also when it races an anti-rug takeover (AUD-BUY-030)"
    requirement: CAP-01
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-BUY-030.test.ts (2 claims)"
        status: pass
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-B/AUD-BUY-030.json (PROOF VALID provedAt e023b4b)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Whether a deliberate buy of a token the chain already holds (a trades row) must be refused"
    verification: []
    human_judgment: true
    rationale: "Operator decision returned by this plan (D-70): it changes what the deliberate buy may buy"

duration: 2h 5m
completed: 2026-11-18
---

# Phase 24 Plan 13: Deliberate buy inside the main bot Summary

**The deliberate buy now runs inside the main bot (`npm start -- --deliberate-buy --chain --token --amount`, the script a thin launcher), after the full boot, through the D-12 intent path, the bot's guards with a typed `BUY <amount> <chain> <token>` confirmation and per-buy `OVERRIDE <guard>`, a signing-time guard re-check, and a public leg pinned to the private nonce; the bot keeps monitoring the position. Three findings fixed and proven, including the only S0.**

## Performance

- **Duration:** 2h 5m
- **Started:** 2026-11-18T20:20:00Z
- **Completed:** 2026-11-18T22:26:00Z
- **Tasks:** 3 of 3
- **Files modified:** 29

## Accomplishments

- **AUD-BUY-001 (S0) fixed** (a833e59, proof provedAt a833e59, PROOF VALID): the launcher starts the main bot, which takes its lock, boots, resumes and arms every open position, buys, and is still running and polling the position, with its anti-rug log subscription for the pair live, after the observation window.
- **AUD-SCRIPTS-004 fixed** (dbcf6b5, proof provedAt dbcf6b5, PROOF VALID): guards (max position size, open positions, total exposure, max capital, cooldown, daily loss, circuit breaker, pause) before the prompt, per-buy `OVERRIDE <guard>`, the exact `BUY` phrase (end of input refuses), the 5-second window removed, and the guards evaluated again inside the nonce lock immediately before the intent row and the first signature, the authorization bound to the exact instruction.
- **AUD-BUY-030 fixed** (e023b4b, proof provedAt e023b4b, PROOF VALID): the public leg is signed on the nonce the private attempts recorded in the intent row; the private hashes go to the public settle as `priorHashes`, so a late private landing is recorded as the buy (also when an anti-rug takeover races it: the taker re-signs on the next nonce).
- 24-12 hand-off closed: the deliberate public leg's `settleUnderLock` carries the intent `onSigned` hook (every replacement hash and a takeover hash, tagged takeover, in the intent row before its broadcast); a D-57 takeover resolves the intent `not-landed` `preempted-by-antirug: <hash>` through `decideIntent` (the one owner), the startup step logs `deliberate.preempted-by-antirug`, releases its claim and reservation and never retries.
- Runbook (`docs/operations/going-live.md`): a "Deliberate (manual) buy" section with the one-line command.

## Task Commits

1. **Task 1: AUD-BUY-001, the deliberate buy inside the main bot**
   - `bf822da` test(24-13): sentinel wallet test mutex; AUD-BUY-001's launcher child runs inside it
   - `a833e59` behavior(24-13): the deliberate buy runs inside the main bot, which keeps monitoring the position it bought (Fixes: AUD-BUY-001)
   - `973416b` docs(24-13): R2 proof record for AUD-BUY-001
2. **Task 2: AUD-SCRIPTS-004, guards, typed confirmation, per-buy override, signing-time re-check**
   - `0ac50be` test(24-13): AUD-SCRIPTS-004 RED (four knownBug claims, recorded confirmed)
   - `dbcf6b5` behavior(24-13): a deliberate buy runs the bot's guards, asks for a typed confirmation and re-checks the guards at signing time (Fixes: AUD-SCRIPTS-004)
   - `2f02611` docs(24-13): R2 proof record for AUD-SCRIPTS-004
3. **Task 3: AUD-BUY-030, the public leg pinned to the private nonce; end-of-plan proofs**
   - `e023b4b` behavior(24-13): the deliberate public buy is pinned to its private attempts' nonce, so a late private landing is the one buy (Fixes: AUD-BUY-030)
   - `01cc77b` docs(24-13): R2 proof record for AUD-BUY-030
   - `ace7798` docs(24-13): re-audit row for src/main.ts after the deliberate-buy command line
   - `5d9821d` test(24-13): AUD-BUY-030's converted claim test gets its own time limit

## Findings fixed (from Fixes: lines)

| Finding | Sev | Card / ruling | Fix commit | Proof (provedAt) |
|---------|-----|---------------|-----------|------------------|
| AUD-BUY-001 | S0 | OD-26 / D-24 (D-12, D-07) | a833e59 | PROOF VALID a833e59ac8063034f4438cafacdf8188511eff2e (RED 2x on both labels, GREEN 2x 2/2) |
| AUD-SCRIPTS-004 | S2 | OD-69 / D-26 (D-13) | dbcf6b5 | PROOF VALID dbcf6b58df8be1db9c639846cd1fbf786c184a10 (RED 2x on all four labels, GREEN 2x 4/4) |
| AUD-BUY-030 | S1 | OD-34 / D-25 (D-57, D-58) | e023b4b | PROOF VALID e023b4b0b4057e60c71da96e1f6db83f96631ba7 (RED 2x on both labels, GREEN 2x 2/2) |

3 findings fixed. AUD-SCRIPTS-002 stays open (its knownBug reproduces for recover-sell-ladys and the legacy scripts; its row edit is recorded in rails-test-edits.json).

## RED runs of the plain cases (not R2-proved; 24-FIX-PROTOCOL.md section 3 step 4)

At the fix's parent (the new test file copied into a fresh worktree at that commit):
- AUD-BUY-001 "intent row ... before the node receives its first submission" at bf822da: fails, no intent row (`expected [] to have a length of 1`).
- AUD-BUY-001 "post-buy bookkeeping fails ... one tracked, armed position" at bf822da: fails, the position is never armed (the arming wait ends after 300 s of fake time).
- AUD-TX-002 "replacement hash is in the deliberate buy intent row" at bf822da: fails, no intent row (`expected [] to include <replacement hash>`).
- AUD-TX-002 "takeover hash is in its intent row tagged takeover ..." at bf822da: fails, no intent row; under the named mutation "executeDeliberateBuy leaves the intent signed after a takeover" at a833e59: fails, the intent reads `{ state: 'signed', reason: null }` instead of `not-landed`, `preempted-by-antirug: <hash>`.
- AUD-SCRIPTS-004 race (same-token snipe during the prompt) at 0ac50be: fails, the snipe is not skipped as claimed.
- AUD-SCRIPTS-004 race (last open-position slot) at 0ac50be: fails, the snipe of the other token is not refused.
- AUD-SCRIPTS-004 authorization mismatch at 0ac50be: fails, the call does not refuse (`expected undefined to be 'DeliberateBuyRefused'`).

Under named mutations of the fix tree (dbcf6b5), the cases on mechanisms the fix creates:
- full cap: "the refused deliberate buy keeps its forced reservation" (finally releases the claim only): fails, `openPositions` reads 2 after the refusal, not 1.
- D-57 release (AUD-TX-002): "the deliberate block keeps the claim after a takeover" (finally releases the reservation only): fails, a later detection of the token logs `buy.skip.claimed`.
- OVERRIDE max-position-size: "any typed line overrides a refusing guard": fails, the second deliberate buy accepts the BUY line as an override and then waits at its confirmation, so the bounded wait for the second step ends unmet (the case did not pass; its failure is the bounded wait, not an assertion).

AUD-BUY-030 `late-private-landing-beats-antirug-takeover` under the named mutation "the public leg's settle is called without priorHashes" (e023b4b): fails on its label, `deliberateOutcome: 'null'`, `landedNotOursAlerts: 1`, `antiRugSellNonce: null`, `antiRugSold: false`.

## New and converted test files (for the Wave B gate's AC-10 repeat run)

- New: `test/realpath/triage/AUD-SCRIPTS-004.test.ts`, `test/unit/mainArgs.test.ts` (and the fixture `test/realpath/triage/fixtures/deliberateLauncher.ts`, the harness `test/realpath/harness/sentinelWalletMutex.ts`).
- Converted: `test/realpath/triage/AUD-BUY-001.test.ts` (split into one test per claim), `test/realpath/triage/AUD-BUY-030.test.ts`, `test/realpath/triage/AUD-SCRIPTS-004.test.ts`.
- New cases in existing files: `test/realpath/triage/AUD-TX-002.test.ts` (three deliberate cases).
- Setup-only edits: `AUD-SCRIPTS-002.test.ts` (row edit), `AUD-EXIT-018.test.ts`, `AUD-BUY-020.test.ts`, `AUD-TX-002.test.ts` (`heldTAndDeliberatePublic`).

## Gates

- **End gate** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>` at 5d9821d: outdir `C:\Users\jackc\AppData\Local\Temp\claude\6e5f7d5f059d8da4\5878b06e-31f5-47cf-a89e-af8247712e77\scratchpad\gate-24-13c` (GATE-RESULT.json there), **GATE_FAIL=0**, 291 files (unit 127, integration 35, realpath 129), 2172/2172 passed (unit 1200, integration 268, realpath 704), 0 failed, 0 unhandled errors, verdict untouched, manifest equal, ledger ok, run vpu-20261118T221338-19572-c4cf7a, nonLoopbackAllowed 0, telegramAllowed 0. Every step ok (tsc x3, suite, recordings-compared, both mock gates, census, mutant manifest, check:commits, check.ts triage PASS, phase24 through A PASS pending 37, src/scripts/dashboard clean). Only this SUMMARY and the STATE/ROADMAP commit follow it (docs).
- Two earlier gate runs, both replaced: run 1 at 01cc77b (suite 2172/2172 passed) failed only `check.ts` (triage and phase24), because `src/main.ts`, added after the audit base, had no ledger row at its new last-change SHA; fixed by ace7798 (re-audit row). Run 2 was stopped by me (process tree killed) after run 1's timings showed AUD-BUY-030's converted test at 9.4 s against its 15 s limit; 5d9821d gave it its own limit; run 3 is the recorded gate.
- **Flip gate** `check-knownbug-flips.ts --head --since 31c5f34` (after the last fix commit): `FLIPS OK named=AUD-BUY-001,AUD-BUY-030,AUD-SCRIPTS-004 flipped=` (realpath run exit 0, verdict untouched).
- **Census:** `24 transaction-signing sites (locked 12, unlocked 12, unknown 0, dead 0), floor 22; excluded 1 by auditor and 37 by census; message-signing 1`. The floor does not move: `scripts/deliberate-buy.ts` never held a census site of its own (it delegated to `executeDeliberateBuy`), so `signing-census-exceptions.json` needed no change; the public leg's router send became a `signTransaction` inside the same nonce lock (still 12 locked), and its broadcast of the signed bytes is excluded by the census (36 -> 37).
- tsc (tsconfig.json, tsconfig.bot.json, dashboard) clean; both mock gates 0 violations; `red-proof-conversions --check-manifest` MANIFEST-OK (no mutant row text moved); `git status --porcelain src scripts dashboard` empty.

## Test timing (full run, gate 3's JSON report)

Launcher tests (own limits 420 s): AUD-BUY-001 monitor 55.7 s, anti-rug 72.7 s; AUD-SCRIPTS-004 no-buy-guards 84.6 s, no-typed-confirmation 69.4 s, guard-changed 26.9 s. In-process cases with their own limits (120 to 180 s): at most 2.7 s. AUD-BUY-030 public-buy-not-pinned 9.4 s against the 15 s default, so 5d9821d gave it `{ timeout: 60_000 }` (1.6 s alone). Every other new case runs under 3.1 s against 15 s.

## Decisions Made

- **D-70 (returned to the operator, see "Operator decision needed"):** the plan asks the deliberate buy's in-lock re-check to refuse "the token's sniped state" (any trades row of the token on the chain) as the snipes do. That changes what a deliberate buy may buy (it could never add to a held position, nor re-buy a token traded once), and it removes the only path two converted tests use (AUD-EXIT-018's and AUD-BUY-020's second open trade of one token, whose fixes 24-10 made). Real alternatives with different money outcomes (AC-47), so I did not choose: the re-check refuses only an unresolved buy intent of the same chain and token (an in-flight buy; part of every option), and a held token is bought as before (21.3-06 WR-02).
- **D-71:** the plan says `executeDeliberateBuy` "returns the inserted trades row id" and the startup flow arms through `recordAndArmDeliberateBuy`. The safer reading keeps the return value (the landed hash, which the converted and direct-call tests read) and keeps record and arm inside `executeDeliberateBuy`, so every caller gets the same records and arming; `recordAndArmDeliberateBuy` writes with the intent link and arms by the inserted id (no `getTradeIdForPendingToken` call in `src/bot.ts`).
- **D-72:** `withSentinelWalletMutex` uses the processLock mechanism (SQLite `locking_mode EXCLUSIVE`, `BEGIN EXCLUSIVE`, busy timeout 0) on `<tmp>/csb-test-sentinel-mutex/<address>.lock` directly: `acquireProcessLock` pins its lock for the life of the process (a second call refuses) and has no release, which a per-test mutex needs.
- **D-73:** the circuit breaker is in-memory state of the process that runs anti-rug, and a launcher child cannot complete a base V2 snipe (GoPlus is non-loopback under the rails), so the breaker claim, the two race cases, the full-cap and override cases, the authorization mismatch and the D-57 release case run in process through the startup step's own exported functions (`checkDeliberateBuyGuards`, `confirmDeliberateBuy`, `executeDeliberateBuy`, `runDeliberateBuy`; function seams, no env or flag). The three other AUD-SCRIPTS-004 claims run through the launcher (the dashboard pause on the child's own dashboard).
- **D-74:** the breaker case is its own claim, `guard-changed-during-confirmation-breaker` (one `fixedBug` per test).
- **D-75:** the snipe cooldown is one of D-26's guards. Tests that call `executeDeliberateBuy` right after a snipe drive past `SNIPE_COOLDOWN_MS` first (AUD-TX-002 `heldTAndDeliberatePublic`, AUD-EXIT-018); AUD-BUY-020 (clock stepped back behind the snipe, so the cooldown refuses) passes the operator's per-buy override of that one guard as its authorization.
- The startup step buys on the chain's first V2 DEX, as the script did. The instruction is never written anywhere.
- AUD-BUY-030's converted claim test uses 5 s reconcile windows: with the default 45 s windows, its late private landing came after the attempt's own 60 s swap deadline and reverted (it bought nothing; Phase 23's test counted that reverted landing as a landed buy). With 5 s windows the landing is a real buy, so the RED (two real buys) and the GREEN (the private landing recorded and armed) both mean what they say.

## Deviations from Plan

### Auto-fixed issues

**1. [Rule 3 - Blocking] `escalatePrivateBuy` takes the deliberate buy's intent hooks**
- **Found during:** Task 1. **Issue:** the private leg's broadcast handle is built inside `src/utils/txManager.ts`; the intent's `onSigned` could not reach the strategy. **Fix:** an optional fifth parameter `intentHooks` (`onSigned`, `token`); other callers unchanged. **Committed in:** a833e59.

**2. [Rule 3 - Blocking] mocked unit and integration files gained the intent and guard stubs**
- **Found during:** Tasks 1-2. **Issue:** `noDoubleBuyReconcile`, `deliberateBuyArmMonitoring`, `deliberateBuyAffordability` and `botWiring` mock `src/utils/db` and `src/riskManager` without the new calls. **Fix:** inert stubs (intent insert/append/link, `evaluateDeliberateBuyGuards` passing), the wallet mock's provider broadcast, and the public broadcast modelled through the same `swapFoTBuyMock` spy; no assertion changed. **Committed in:** a833e59, dbcf6b5.

**3. [Rule 1 - Bug] `src/main.ts` re-audit row**
- **Found during:** the end gate. **Issue:** `check.ts` requires a ledger row for `src/main.ts` at its last-change SHA. **Fix:** ace7798. **Verification:** both register stages PASS, gate 3 GATE_FAIL=0.

**4. [Rule 2] AUD-BUY-030 converted test time limit** (5d9821d), per the timing rule.

Also: the project-root pin guard first ran after my first file write (the mutex harness file); it passed then and before every commit.

**Total deviations:** 4 auto-fixed (2 blocking, 1 bug, 1 timing). **Impact:** none on trading behavior beyond the plan.

## Issues Encountered

- `VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token` in the flip-gate output: diagnosed, the designed message of `test/realpath/recordingsGuard.test.ts`, which sets that switch to test values (`test/realpath/harness/serializer.ts` prints it once). Not caused by this plan.
- Bash heredocs on this machine turn `\\n` into a newline; every file with escapes was written through the Write/Edit tools afterwards.

## Operator decision needed (D-70)

Should a deliberate buy be refused when the bot already holds a position in that token on that chain? See the checkpoint in this plan's return: option A refuses it (the plan's text: also any token ever traded there), option B keeps today's behavior (implemented now), option C refuses only while a position in that token is open. Until you rule, a deliberate buy of a held token goes through as before.

## STATE.md updates

- Blockers/Concerns, AUD-ANTIRUG-025 line: adds that AUD-BUY-001 is fixed by 24-13 in a833e59 (proof provedAt a833e59); verification at the Wave B gate (24-15).
- Operating Notes: the "No deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" rule is KEPT (AC-35 updates it at 24-15 after both proofs are verified). The "Bot start" line now names the deliberate-buy command.
- A Blockers/Concerns line for the pending D-70 operator decision.

## Next Phase Readiness

Ready for 24-14. The Wave B gate (24-15) re-validates these three proofs, runs AC-10 over the files listed above, and applies AC-35.

## Self-Check: PASSED

- Files: `src/main.ts`, `scripts/deliberate-buy.ts`, `test/realpath/harness/sentinelWalletMutex.ts`, `test/realpath/triage/AUD-SCRIPTS-004.test.ts`, the three proof records: present.
- Commits bf822da, a833e59, 973416b, 0ac50be, dbcf6b5, 2f02611, e023b4b, 01cc77b, ace7798, 5d9821d: on this branch.
- Acceptance: launcher signs nothing (no provider/wallet/signer); `fixedBug(ctx, 'AUD-BUY-001'` both claims; rails-test-edits entry citing AUD-BUY-001; runbook one-line command; no `getTradeIdForPendingToken` in `src/bot.ts`; no 5-second window text in `src/bot.ts` or the script; `evaluateDeliberateBuyGuards` exported, `reserveRiskBudget` takes `{ force: true }`; public nonce equals the private nonce in AUD-BUY-030's record.
