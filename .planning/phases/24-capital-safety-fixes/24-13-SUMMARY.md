---
phase: 24-capital-safety-fixes
plan: 13
subsystem: deliberate-buy
tags: [deliberate-buy, main-entry, parseArgs, intent-row, nonce-pin, d-24, d-25, d-26, d-57, d-70]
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
  - "D-70: a deliberate buy is refused while the chain holds an open position of the token (buy row 'pending') or an unresolved buy intent of it; one check (deliberateHeldReason) before the typed confirmation and in the nonce lock; op deliberate.skip.held, alerted, not overridable"
  - "src/utils/db.ts selectOpenBuyOfToken"
  - "scripts/deliberate-buy.ts: thin launcher, signs nothing"
  - "test/realpath/harness/sentinelWalletMutex.ts withSentinelWalletMutex(fn)"
affects: [24-14, 24-15, 24-21]

actuals:
  tokens: 50396
  tasks: 3
  commits: 21
plan_head_before: 31c5f349200f22545beeb8d4721778e64063c9c0
plan_head_after: cd009c6d6f4f12c64812409b7c67f8f14cb772aa

tech-stack:
  added: []
  patterns:
    - "A deliberate buy runs only inside the main bot, after the full boot; the instruction is command-line only"
    - "A launcher-driven real-path test: railed child with VITEST unset, inside withSentinelWalletMutex, bounded real-time waits that keep the chain moving"
    - "Startup-step functions are exported so in-process tests drive the exact step (no env or flag seam)"
    - "A state no bot path can reach any more (after a refusal) is written by the test into its own temp database at a seam found by a hold, the way the bot records it, so a fixed finding's test keeps guarding its code"

key-files:
  created:
    - test/realpath/harness/sentinelWalletMutex.ts
    - test/realpath/triage/AUD-SCRIPTS-004.test.ts
    - test/realpath/triage/fixtures/deliberateLauncher.ts
    - test/realpath/deliberateHeld.test.ts
    - test/unit/mainArgs.test.ts
    - .planning/audit/reviews/DELIBERATE-HELD-REVIEW-01.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-B/pinned-fe7f936.json
  modified:
    - src/main.ts
    - src/bot.ts
    - src/riskManager.ts
    - src/utils/txManager.ts
    - src/utils/db.ts
    - scripts/deliberate-buy.ts
    - docs/operations/going-live.md
    - test/realpath/triage/AUD-BUY-001.test.ts
    - test/realpath/triage/AUD-BUY-030.test.ts
    - test/realpath/triage/AUD-TX-002.test.ts
    - test/realpath/triage/AUD-SCRIPTS-002.test.ts
    - test/realpath/triage/AUD-SCRIPTS-004.test.ts
    - test/realpath/triage/AUD-EXIT-018.test.ts
    - test/realpath/triage/AUD-BUY-020.test.ts
    - test/realpath/triage/fixtures/AUD-TX-003-second-launch.ts
    - test/realpath/triage/fixtures/scriptsStatic.ts
    - test/unit/bot/noDoubleBuyReconcile.test.ts
    - test/unit/bot/deliberateBuyArmMonitoring.test.ts
    - test/unit/bot/deliberateBuyAffordability.test.ts
    - test/unit/bot/snipeFailClean.test.ts
    - test/integration/anti-rug/botWiring.test.ts
    - .planning/audit/inputs/rails-test-edits.json
    - .planning/audit/ledger/BUY.json
    - .planning/phases/24-capital-safety-fixes/24-CONTEXT.md

key-decisions:
  - "D-70 (operator ruling, 2026-11-18): a deliberate buy is refused while the chain still holds the token, an open position in it (buy row status 'pending', D-23, a held position after a failed exit included) or an unresolved buy intent of it; before the typed confirmation and again in the nonce lock, one function; a token whose buys are all 'sold' or 'failed' is bought as before (fe7f936, pinned proof valid)"
  - "D-70 second answer (operator, 2026-11-18, option A): AUD-BUY-020's real-path test writes the other open row of the token into its own temp database while the real deliberate buy is in flight (after its D-70 check, before it records); claim name, correct and actual unchanged (62b9a6e)"
  - "D-71: executeDeliberateBuy keeps returning the landed hash and keeps recording and arming the position itself (by the id its own insert returned), so every caller, direct test calls included, gets the same records and arming"
  - "D-72: withSentinelWalletMutex uses the processLock SQLite exclusive-lock mechanism directly, not acquireProcessLock (which pins its lock for the life of the process and has no release)"
  - "D-73: the breaker claim, the race cases, the full-cap and override cases, the authorization-mismatch case and the D-57 release case run in process through the startup step's own exported functions; the three other AUD-SCRIPTS-004 claims run through the launcher"
  - "D-74: the breaker case is its own claim, guard-changed-during-confirmation-breaker (one fixedBug per test)"
  - "D-75: the deliberate guard set includes the snipe cooldown (D-26 lists it); tests that call executeDeliberateBuy right after a snipe move past SNIPE_COOLDOWN_MS (AUD-BUY-020 no longer snipes first after 62b9a6e, so it passes no override)"
  - "The D-70 refusal is a containment commit (Pinned-by: test/realpath/deliberateHeld.test.ts), not a second Fixes: AUD-BUY-001 commit, which would not be consecutive with a833e59 (AC-14)"
  - "AUD-BUY-020's other open row is written as a landed buy is recorded (trades row and its LP baseline in one transaction), so with the fix reversed the claim fails on its label, not on a missing baseline"

patterns-established:
  - "One deliberate-buy intent row per run; every hash of both legs appended before its send"
  - "A deliberate public leg's settle gets the private hashes at the pinned nonce as priorHashes"
  - "One held check (deliberateHeldReason) serves both the pre-confirmation guard step and the in-lock re-check"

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
    description: "A deliberate buy is refused while the chain still holds the token (an open position, a held one after a failed exit included, or a buy of it in flight), before the typed confirmation and in the nonce lock; a fully closed token is bought as before (D-70)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/deliberateHeld.test.ts (5 plain cases)"
        status: pass
      - kind: other
        ref: "scripts/revert-proof.ts --validate proofs/wave-B/pinned-fe7f936.json (PROOF VALID pinned fe7f936)"
        status: pass
    human_judgment: false

duration: 2h 50m
completed: 2026-11-19
---

# Phase 24 Plan 13: Deliberate buy inside the main bot Summary

**The deliberate buy now runs inside the main bot (`npm start -- --deliberate-buy --chain --token --amount`, the script a thin launcher), after the full boot, through the D-12 intent path, the bot's guards with a typed `BUY <amount> <chain> <token>` confirmation and per-buy `OVERRIDE <guard>`, a signing-time guard re-check, and a public leg pinned to the private nonce; the bot keeps monitoring the position. Per the operator's D-70 ruling it refuses a token the chain still holds (open position or buy in flight), before the confirmation and in the nonce lock. Three findings fixed and proven, including the only S0.**

## Performance

- **Duration:** about 2h 50m over three agents (first agent 2h 5m, 2026-11-18T20:20Z to 22:26Z; the second agent's D-70 work and hand-off; the third agent about 45 min, ending 2026-11-19T00:22Z)
- **Started:** 2026-11-18T20:20:00Z
- **Completed:** 2026-11-19T00:22:00Z
- **Tasks:** 3 of 3, plus the D-70 follow-up
- **Files modified:** 35

## Accomplishments

- **AUD-BUY-001 (S0) fixed** (a833e59, proof provedAt a833e59, PROOF VALID): the launcher starts the main bot, which takes its lock, boots, resumes and arms every open position, buys, and is still running and polling the position, with its anti-rug log subscription for the pair live, after the observation window.
- **AUD-SCRIPTS-004 fixed** (dbcf6b5, proof provedAt dbcf6b5, PROOF VALID): guards (max position size, open positions, total exposure, max capital, cooldown, daily loss, circuit breaker, pause) before the prompt, per-buy `OVERRIDE <guard>`, the exact `BUY` phrase (end of input refuses), the 5-second window removed, and the guards evaluated again inside the nonce lock immediately before the intent row and the first signature, the authorization bound to the exact instruction.
- **AUD-BUY-030 fixed** (e023b4b, proof provedAt e023b4b, PROOF VALID): the public leg is signed on the nonce the private attempts recorded in the intent row; the private hashes go to the public settle as `priorHashes`, so a late private landing is recorded as the buy (also when an anti-rug takeover races it: the taker re-signs on the next nonce).
- **D-70 refusal** (fe7f936, containment commit, pinned proof PROOF VALID): a deliberate buy is refused (op `deliberate.skip.held`, alerted `*[DELIBERATE BUY REFUSED]*`, nothing sent, the bot keeps running and monitoring) while the chain has an open buy row of the token or an unresolved buy intent of it, checked before the typed confirmation (so the operator is never asked to confirm a buy that will be refused) and again inside the nonce lock before the intent row. Not overridable. A token whose earlier buys are all closed or never landed is bought as before.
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
   - `0ecd8b1` docs(24-13): first SUMMARY and STATE/ROADMAP progress (roadmap progress for this plan is recorded there, once)
4. **D-70 follow-up (continuations 1 and 2)**
   - `c7e7cd4` docs(24): orchestrator brief carrying the operator's D-70 answer
   - `bae865c` docs(24-13): record the operator's ruling D-70 (24-CONTEXT.md, DELIBERATE-HELD-REVIEW-01)
   - `efb3cd6` test(24-13): tests that bought more of a held token reach the same code another way
   - `3fad3e7` docs(24-13): continuation 1 hand-off (the refusal prepared as a patch; AUD-BUY-020 to the operator)
   - `e4f65f3` docs(24): orchestrator brief carrying the operator's answer for AUD-BUY-020's test
   - `de62d0e` docs(24-13): record the operator's second D-70 answer
   - `62b9a6e` test(24-13): AUD-BUY-020's test writes the other open row of the token while the deliberate buy is in flight
   - `fe7f936` behavior(24-13): a deliberate buy is refused while the chain still holds the token (Pinned-by: test/realpath/deliberateHeld.test.ts)
   - `cd009c6` docs(24-13): pinned proof record for fe7f936

## Findings fixed (from Fixes: lines)

| Finding | Sev | Card / ruling | Fix commit | Proof (provedAt) |
|---------|-----|---------------|-----------|------------------|
| AUD-BUY-001 | S0 | OD-26 / D-24 (D-12, D-07) | a833e59 | PROOF VALID a833e59ac8063034f4438cafacdf8188511eff2e (RED 2x on both labels, GREEN 2x 2/2) |
| AUD-SCRIPTS-004 | S2 | OD-69 / D-26 (D-13) | dbcf6b5 | PROOF VALID dbcf6b58df8be1db9c639846cd1fbf786c184a10 (RED 2x on all four labels, GREEN 2x 4/4) |
| AUD-BUY-030 | S1 | OD-34 / D-25 (D-57, D-58) | e023b4b | PROOF VALID e023b4b0b4057e60c71da96e1f6db83f96631ba7 (RED 2x on both labels, GREEN 2x 2/2) |

3 findings fixed. AUD-SCRIPTS-002 stays open (its knownBug reproduces for recover-sell-ladys and the legacy scripts; its row edit is recorded in rails-test-edits.json).

Containment commit: fe7f936 (the D-70 refusal), `Pinned-by: test/realpath/deliberateHeld.test.ts`, record `proofs/wave-B/pinned-fe7f936.json`: RED twice with the commit reversed (5 tests, 4 failed, 1 passed: the closed-token case passes either way; no file errors), GREEN twice 5/5, every run verdict untouched, ledger ok, nonLoopbackAllowed 0, telegramAllowed 0; `--validate`: `PROOF VALID pinned fe7f93654a2b3f6ee07363544eacab8445917af7 provedAt=fe7f93654a2b3f6ee07363544eacab8445917af7`. It carries no `Fixes:` line: AUD-BUY-001's only fix commit is a833e59 and the fix commits of AUD-SCRIPTS-004 and AUD-BUY-030 follow it, so a second `Fixes: AUD-BUY-001` commit would not be consecutive (AC-14). The AUD-BUY-001 record therefore stays the one at a833e59 (not replaced).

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

D-70 refusal (`test/realpath/deliberateHeld.test.ts`): RED without the src part (the second agent's run at efb3cd6, and the pinned proof twice at fe7f936): 4 failed, 1 passed; the refusal cases fail on their assertions (`{ promptReads: 1, held: [] }`, `{ refusals: ['cooldown'], held: [] }` twice, and the direct call LANDED a second buy), the closed-token case passes either way.

Edited setups of fixed findings' tests, each RED under a named mutation of today's tree (recorded non-weakening edits):
- efb3cd6 (second agent): AUD-EXIT-018 (resume path, "registerExitMonitor ignores its position": `expected { everyOpenTradePolled: false }`), AUD-BUY-025 on `heldTAndDeliberatePublic` ("TAKEOVER_ELIGIBLE_OPS empty": `expected { takerRoute: null, ... }`), the AUD-TX-002 startup-step takeover case ("the deliberate block keeps the claim after a takeover"), the AUD-SCRIPTS-004 full-cap and override cases (as recorded above). Commit body lists each.
- 62b9a6e (this agent): AUD-BUY-020 `link-by-latest-pending-row` under "the deliberate record-and-arm step links by the latest pending row" (`recordAndArmDeliberateBuy` arms and returns `getTradeIdForPendingToken`'s id, as before a6baa0e): fails on its label, `expected { secondExitStateFor: null, secondRegisteredFor: null } to strictly equal { secondExitStateFor: 2, secondRegisteredFor: 2 }`; GREEN with the fix, before the refusal (1/1, 1.18 s) and after it (in fe7f936's gate and the end gate).

## New and converted test files (for the Wave B gate's AC-10 repeat run)

- New: `test/realpath/triage/AUD-SCRIPTS-004.test.ts`, `test/realpath/deliberateHeld.test.ts`, `test/unit/mainArgs.test.ts` (and the fixture `test/realpath/triage/fixtures/deliberateLauncher.ts`, the harness `test/realpath/harness/sentinelWalletMutex.ts`).
- Converted: `test/realpath/triage/AUD-BUY-001.test.ts` (split into one test per claim), `test/realpath/triage/AUD-BUY-030.test.ts`, `test/realpath/triage/AUD-SCRIPTS-004.test.ts`.
- New cases in existing files: `test/realpath/triage/AUD-TX-002.test.ts` (three deliberate cases).
- Reworked setups (recorded non-weakening edits): `test/realpath/triage/AUD-EXIT-018.test.ts`, `test/realpath/triage/AUD-TX-002.test.ts` (`heldTAndDeliberatePublic`, the startup-step takeover case), `test/realpath/triage/AUD-SCRIPTS-004.test.ts` (full-cap and override cases), `test/realpath/triage/AUD-BUY-020.test.ts`, and the fixture `test/realpath/triage/fixtures/AUD-TX-003-second-launch.ts`.
- Setup-only edit from the first agent: `AUD-SCRIPTS-002.test.ts` (row edit).

## Gates

- **End gate** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A <outdir>` at cd009c6 (after the last code commit fe7f936; only its proof record, docs, sits between): outdir `C:\Users\jackc\AppData\Local\Temp\claude\6e5f7d5f059d8da4\5878b06e-31f5-47cf-a89e-af8247712e77\scratchpad\gate-24-13-c2` (GATE-RESULT.json there), **GATE_FAIL=0**, 292 files (unit 127, integration 35, realpath 130), 2177/2177 passed (unit 1200, integration 268, realpath 709), 0 failed, 0 skipped, 0 unhandled errors, verdict untouched (GATE-RESULT verdict pass), manifest equal, ledger ok, run vpu-20261119T000924-20964-afd076, nonLoopbackAllowed 0, telegramAllowed 0. Every step ok: tsc x3, full railed suite (wall 381 s), recordings-compared, both mock gates, census, mutant manifest, check:commits, check.ts triage PASS (fail 0, pending 0), phase24 through A PASS (fail 0, pending 37), src/scripts/dashboard clean. Only docs commits (this SUMMARY, STATE/ROADMAP) follow it.
- Earlier end gates, replaced: the first agent's run 3 at 5d9821d (GATE_FAIL=0, 291 files, 2172/2172, run vpu-20261118T221338-19572-c4cf7a); its runs 1 and 2 are described in the first SUMMARY (run 1 failed only check.ts for the missing src/main.ts ledger row, fixed by ace7798; run 2 stopped on purpose for AUD-BUY-030's time limit, 5d9821d).
- **Flip gate** (once, after the last code commit) `check-knownbug-flips.ts --head --since 31c5f34` at cd009c6: `FLIPS OK named=AUD-BUY-001,AUD-BUY-030,AUD-SCRIPTS-004 flipped=` (21 non-merge commits; realpath run child exit 0, verdict untouched, ledger ok, run vpu-20261119T000519-18560-51dff2, nonLoopbackAllowed 0, telegramAllowed 0). Its one other output line, `VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token`, is the designed message of `test/realpath/recordingsGuard.test.ts` (diagnosed by the first agent).
- **fe7f936's own gate** (D-61 (a)): deliberateHeld 5/5; realpath 13 files 78/78 (the refusal's tests and every realpath test naming the changed functions, plus AUD-EXIT-018 and scenarios/riskAndFees, whose recordings name the deliberate path), nonLoopbackAllowed 0, telegramAllowed 0 (5 loopback connections); unit and integration 162 files 1468/1468; 0 unhandled errors.
- **Proof records:** pinned-fe7f936 PROOF VALID (above). AUD-BUY-020's record re-validated after its test edit: `PROOF VALID AUD-BUY-020 provedAt=a6baa0e8a2ba243dddf0c16124809c47056ec5ed` (it proves the finding at its own fix commit with the test as committed there, so the edit needs no new record). The three 24-13 records are unchanged and valid as recorded.
- **Census:** `24 transaction-signing sites (locked 12, unlocked 12, unknown 0, dead 0), floor 22; excluded 1 by auditor and 37 by census; message-signing 1; 0 problem(s)`. The floor does not move: the refusal adds no signing site, and `scripts/deliberate-buy.ts` never held a census site of its own (it delegated to `executeDeliberateBuy`), so `signing-census-exceptions.json` needed no change.
- tsc (tsconfig.json, tsconfig.bot.json, dashboard) clean; both mock gates 0 violations; `red-proof-conversions --check-manifest` MANIFEST-OK rows 36 (no mutant row text moved by the refusal); `git status --porcelain src scripts dashboard` empty.

## Test timing (full run, the end gate's JSON report)

Launcher tests (own limits 420 s): AUD-BUY-001 monitor 81.1 s, anti-rug 69.2 s; AUD-SCRIPTS-004 no-typed-confirmation 78.5 s, guard-changed 72.1 s, no-buy-guards 51.7 s. Every other 24-13 case runs under 3 s: deliberateHeld at most 2.5 s (limits 60 to 180 s), AUD-BUY-020 1.9 s (limit 60 s), AUD-EXIT-018 2.4 s, AUD-TX-002 at most 2.9 s, AUD-BUY-030 at most 1.9 s (its 60 s limit from 5d9821d).

## Decisions Made

- **D-70 (operator ruling, 2026-11-18; 24-CONTEXT.md, review DELIBERATE-HELD-REVIEW-01):** the operator selected "C: refuse while open (Recommended)" over B (allow adding, as first built) and A (refuse any token with any trades row, the plan's literal text). Implemented in fe7f936. The exact set that refuses: a buy row of the token on the chain with status `pending`, which is D-23's one meaning of open (schema version 9 moved landed failed-exit rows back to pending, so a held position after a failed exit, exit_state `exit_failed_held`, stays `pending`), plus an unresolved buy intent of the token (the in-flight case the first agent already refused). `sold` (a genuine close, the zero-balance close included) and `failed` (a buy that never landed) do not refuse: the trades status CHECK allows only these three values, so nothing else can mean "the wallet may still hold it".
- **D-70 second answer (operator, 2026-11-18, recorded in de62d0e):** the operator selected "A: test injects the row (Recommended)" over C (retire the test at the latest code). AUD-BUY-020's test now writes the other open row while the real deliberate buy is in flight (62b9a6e).
- **Containment, not a fix commit (decided by the second agent, kept):** a new `Fixes: AUD-BUY-001` commit would not be consecutive with a833e59 (AC-14); fe7f936 carries `Pinned-by: test/realpath/deliberateHeld.test.ts` in its final trailer block and has its own pinned proof.
- **AUD-BUY-020's other row carries its LP baseline (this agent, D-68 item 6: the reading that keeps the test honest):** the first try wrote only a trades row; with the fix reversed the test then failed on its anti-rug arming wait (`antirug.register.no-baseline`), not on its label. Since 24-10 every landed buy stores its LP baseline in the same transaction as its row (writeLandedBuy), so the test writes the row that way (insertTradeInTransaction + persistLpBaseline with a readLpBaseline reading of the live pair), and the reversed fix fails on the label.
- **AUD-BUY-020's counterpart assertions (this agent):** the operator's text keeps "Claim and expected results ... word for word"; the claim name, its `correct` and its `actual` are byte-identical. The three counterpart lines below the claim had to follow the new setup, because the first row is now the test's and no buy of this process arms it: exit_state ids `[first, second]` -> `[second]`, registrations of the first trade 1 -> 0, of the second 1 -> 1 (unchanged). Each still rejects the old shape (both links on the first trade) by exact equality, so none is looser; the mapping is in 62b9a6e's body. The safer reading of the ruling's intent (keep the test guarding the fix on every full run), recorded here rather than returned (D-68 item 6).
- D-71..D-75 (first agent) as listed in the frontmatter. D-75's AUD-BUY-020 case no longer applies: the test no longer snipes first, so it passes no cooldown override.
- The startup step buys on the chain's first V2 DEX, as the script did. The instruction is never written anywhere.
- AUD-BUY-030's converted claim test uses 5 s reconcile windows: with the default 45 s windows, its late private landing came after the attempt's own 60 s swap deadline and reverted (it bought nothing; Phase 23's test counted that reverted landing as a landed buy). With 5 s windows the landing is a real buy, so the RED (two real buys) and the GREEN (the private landing recorded and armed) both mean what they say.

## Deviations from Plan

### Auto-fixed issues

**1. [Rule 3 - Blocking] `escalatePrivateBuy` takes the deliberate buy's intent hooks**
- **Found during:** Task 1. **Issue:** the private leg's broadcast handle is built inside `src/utils/txManager.ts`; the intent's `onSigned` could not reach the strategy. **Fix:** an optional fifth parameter `intentHooks` (`onSigned`, `token`); other callers unchanged. **Committed in:** a833e59.

**2. [Rule 3 - Blocking] mocked unit and integration files gained the intent and guard stubs**
- **Found during:** Tasks 1-2 and the D-70 refusal. **Issue:** `noDoubleBuyReconcile`, `deliberateBuyArmMonitoring`, `deliberateBuyAffordability`, `snipeFailClean` and `botWiring` mock `src/utils/db` and `src/riskManager` without the new calls. **Fix:** inert stubs (intent insert/append/link, `evaluateDeliberateBuyGuards` passing, `selectOpenBuyOfToken` returning nothing), the wallet mock's provider broadcast, and the public broadcast modelled through the same `swapFoTBuyMock` spy; no assertion changed. **Committed in:** a833e59, dbcf6b5, fe7f936.

**3. [Rule 1 - Bug] `src/main.ts` re-audit row**
- **Found during:** the first end gate. **Issue:** `check.ts` requires a ledger row for `src/main.ts` at its last-change SHA. **Fix:** ace7798. **Verification:** both register stages PASS.

**4. [Rule 2] AUD-BUY-030 converted test time limit** (5d9821d), per the timing rule.

**5. [Ruling-driven] tests that bought more of a held token moved to other paths** (second agent, efb3cd6): AUD-EXIT-018 (resume of an older database's two open rows), AUD-BUY-025 / AUD-TX-002 / AUD-EXIT-009 (`heldTAndDeliberatePublic` buys a second token B), the AUD-TX-002 startup-step takeover case (T on sushiswap-v2, B on uniswap-v2), the AUD-SCRIPTS-004 full-cap and override cases, and the `secondLaunch` fixture (also accepts an ETH sushiswap-v2 scenario; uniswap-v2 callers get the same B). No claim name, correct, actual or counterpart changed; each RED under a named mutation; 12 files 103/103 before the refusal.

**6. [Ruling-driven] AUD-BUY-020's setup** (this agent, 62b9a6e): see Decisions (the injected row with its LP baseline, the counterpart mapping).

Also: the project-root pin guard first ran after the first agent's first file write (the mutex harness file); it passed then and before every commit of all three agents.

**Total deviations:** 6 (2 blocking, 1 bug, 1 timing, 2 ruling-driven test setups). **Impact:** no trading-behavior change beyond the plan and the D-70 ruling.

## Issues Encountered

- `VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token` in the flip-gate output: diagnosed, the designed message of `test/realpath/recordingsGuard.test.ts`, which sets that switch to test values (`test/realpath/harness/serializer.ts` prints it once). Not caused by this plan.
- Bash heredocs on this machine turn `\\n` into a newline; every file with escapes was written through the Write/Edit tools afterwards.
- AUD-BUY-020's first mutation run passed when the mutation used a `require()` inside `src/bot.ts`: the call threw inside the arming, which the deliberate buy's bookkeeping-error path catches and re-arms by the correct id, so that run proved nothing. Diagnosed and redone with a static import (the run recorded above).
- The flip gate's and the end gate's waiting loops were moved to the background by the harness after 180 s; the runs themselves were started detached with logs, and each was reported only after its log showed DONE.

## Operator rulings on this plan (D-70)

- **D-70** (2026-11-18, the first agent's checkpoint): "C: refuse while open (Recommended)". Recorded in bae865c (24-CONTEXT.md D-70, `.planning/audit/reviews/DELIBERATE-HELD-REVIEW-01.json`); the test setups that needed it moved first (efb3cd6); the refusal is fe7f936 with its pinned proof cd009c6.
- **D-70, second answer** (2026-11-18, the second agent's checkpoint): "A: test injects the row (Recommended)". Recorded in de62d0e (a sub-entry under D-70 in 24-CONTEXT.md, `follow_up_responses[0]` in the review record; `check.ts --stage triage` PASS); AUD-BUY-020's test edit is 62b9a6e.
- Until 24-15, the Operating Notes rule "no deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" still stands.

## STATE.md updates

- Blockers/Concerns, AUD-ANTIRUG-025 line: (first agent) adds that AUD-BUY-001 is fixed by 24-13 in a833e59 (proof provedAt a833e59); verification at the Wave B gate (24-15). Unchanged by this agent.
- Blockers/Concerns: the line "Operator decision pending (plan 24-13, D-70)" is replaced by the ruling and its commits (bae865c, efb3cd6, de62d0e, 62b9a6e, fe7f936, cd009c6), because the decision it reported is now made and implemented.
- Operating Notes: the "No deliberate buy until Phase 24 has fixed AUD-BUY-001 and AUD-ANTIRUG-025" rule is KEPT (AC-35 updates it at 24-15). The "Bot start" line gains that a deliberate buy of a token the chain still holds is refused (D-70), so it stays truthful.
- Decisions: a line for D-70 (ruling, second answer, commits) through the state tools. Roadmap progress was recorded once in 0ecd8b1 and is not counted again.

## Next Phase Readiness

Ready for 24-14. The Wave B gate (24-15) re-validates the three proofs and the pinned record for fe7f936, runs AC-10 over the files listed above, and applies AC-35.

## Self-Check: PASSED

- Files: `src/main.ts`, `scripts/deliberate-buy.ts`, `test/realpath/harness/sentinelWalletMutex.ts`, `test/realpath/triage/AUD-SCRIPTS-004.test.ts`, `test/realpath/deliberateHeld.test.ts`, `.planning/audit/reviews/DELIBERATE-HELD-REVIEW-01.json`, the three proof records and `proofs/wave-B/pinned-fe7f936.json`: present.
- Commits bf822da, a833e59, 973416b, 0ac50be, dbcf6b5, 2f02611, e023b4b, 01cc77b, ace7798, 5d9821d, 0ecd8b1, bae865c, efb3cd6, 3fad3e7, de62d0e, 62b9a6e, fe7f936, cd009c6: on this branch; nothing pushed.
- Acceptance: launcher signs nothing (no provider/wallet/signer); `fixedBug(ctx, 'AUD-BUY-001'` both claims; rails-test-edits entry citing AUD-BUY-001; runbook one-line command; no `getTradeIdForPendingToken` in `src/bot.ts`; no 5-second window text in `src/bot.ts` or the script; `evaluateDeliberateBuyGuards` exported, `reserveRiskBudget` takes `{ force: true }`; public nonce equals the private nonce in AUD-BUY-030's record; `deliberateHeldReason` is the one held check, called from `checkDeliberateBuyGuards`, `confirmDeliberateBuy` and `refuseDeliberateIfHeld`; `Pinned-by: test/realpath/deliberateHeld.test.ts` parsed by `git interpret-trailers` on fe7f936.
