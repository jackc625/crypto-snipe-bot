# 24-16 hand-off c2 (third executor, continuation 2, 2026-11-19): every fix and proof done, flip gate passed; Task 7, the end gate and the Task 8 checkpoint remain

Why I stopped: a clean committed boundary after the plan's last fix commit, its proof and the plan's
one flip gate; my context was heavily used, and Task 7 (a new fork test file), the end gate and the
Task 8 checkpoint are well defined. Nothing is uncommitted except the operator's never-staged
`.planning/config.json` and `.planning/state.json`. `src`, `scripts`, `dashboard` are clean.

## Plan base and gates

- Plan base: `98059ff3748707d2efc347b529ac9bc706fc42d3` (unchanged).
- Flip gate (the plan's one, after the last fix commit 9b1de1c): `check-knownbug-flips.ts --head --since 98059ff...`
  at 3359d57: `FLIPS OK named=AUD-BUY-029,AUD-EXIT-001,AUD-EXIT-004,AUD-EXIT-006,AUD-EXIT-011,AUD-EXIT-024,AUD-EXIT-026,AUD-TX-032 flipped=`, exit 0 (31 non-merge commits in range). Do not re-run it (D-61 (f)) unless a fix commit is added.
- End gate `wave-gate.sh B` NOT run yet. Run it ONCE after the last code commit (Task 7's test file is
  under test/fork, which the gate does not run, but it is a code path under test/: run the gate after
  Task 7's commit). Task 9 changes no code unless the operator's run shows a test DEFECT; so run the end
  gate before returning the Task 8 checkpoint and say so in the hand-off (CONTINUATION 1's rule).

## Commits by this executor (all unpushed), in order

| sha | what |
|-----|------|
| db271b2 | docs: operator ruling D-93 recorded (24-CONTEXT.md after D-92; population addition {AUD-TX-032, D-03, OD-45, wave C, S1}; ESC-TX-02 operator fields, ruling fix-now-in-the-nonce-lock-24-16; finding recommendation; review record `reviews/TX032-REVIEW-01.json`, named so because check.ts requires a TRIAGE-REVIEW-01-form id matching the file name, rulings map empty) |
| 6aa4148 | behavior: Fixes AUD-TX-032 (the nonce lock's exit-run hold; details below) |
| a9467e6 | docs: proof AUD-TX-032, PROOF VALID provedAt=6aa4148 |
| 79f18ff | docs: AUD-TESTI-035 evidence (the dotenvSrcSkip (f) diagnosis) |
| fbd5225 | behavior: Fixes AUD-EXIT-004 (Task 4: privateApproval.ts, approve-at-buy, exit-time approvals; 19 recordings; mutant row update) |
| c7aed8a | docs: proof AUD-EXIT-004, PROOF VALID provedAt=fbd5225 |
| f6432af | test: AUD-BUY-029 and AUD-EXIT-024 RED (both recorded confirmed) |
| 65330b7 | behavior: Fixes AUD-BUY-029 (deliberate public leg's tip capped at MEV_BUY_MAX_PRIORITY_FEE_GWEI) |
| aeb5445 | docs: proof AUD-BUY-029, PROOF VALID provedAt=65330b7 |
| 07fc0a8 | test: recordingsGuard AC-23 order repaired (fbd5225's trailing-stop recording: approve-at-buy, no exit public approve) |
| 52132eb | behavior: Fixes AUD-EXIT-024 (estimate-gated reset-first at all three approval sites; 19 recordings, timing only) |
| 2c06ac2 | docs: proof AUD-EXIT-024, PROOF VALID provedAt=52132eb |
| 9b1de1c | behavior: Fixes AUD-EXIT-011 (requote after exit-time approval: fallback, private full and partial) |
| 3359d57 | docs: proof AUD-EXIT-011, PROOF VALID provedAt=9b1de1c |

Earlier agents: f7af77c, 881fb95 (Fixes AUD-EXIT-001), c579254 (proof), b1f0cdf, a5524de, 2f2aa57
(Fixes AUD-EXIT-026), 7e5126a (proof), 240cd13 (Fixes AUD-EXIT-006), d3327de (proof), a115c03
(AUD-EXIT-004 RED), 60a9a00, f99760b (D-92), be9ea85, b4b816d (AUD-TX-032 RED), 20c9864.

Findings fixed in 24-16 (Fixes: lines): AUD-EXIT-001, AUD-EXIT-026, AUD-EXIT-006, AUD-TX-032,
AUD-EXIT-004, AUD-BUY-029, AUD-EXIT-024, AUD-EXIT-011 (8). All eight proof records are in
`proofs/wave-C/` (AUD-EXIT-001/-026/-006 written by the first agent), each validated PROOF VALID.

## The dotenvSrcSkip (f) diagnosis (the CONTINUATION 2 unsettled item)

It is AUD-TESTI-035 again (S3, candidate, owner Phase 29, out of 24-16's scope): the first occurrence
(2026-11-18, 24-12, rail ledger run-20261118T013503) predates any 24-16 code; the second (the second
agent's run, 2026-11-19 15:35 UTC, rail ledger run-20261119T153534) failed at 7781 ms, not the child's
110 s timeout; the probe's module closure (config.ts, notifier.ts, logger, envNumber, redact,
broadcaster; chainRegistry type-only) was untouched by the work in progress; the same unit+integration
run with the same work in progress passed 164 files 1503/1503 with (f) green; 62 direct runs of the
(f) child through spawnRailedChild under heavy CPU load (6 burners, then 2 x cores) all passed. Root
cause still not shown. Candidate recorded: pino's default asynchronous SonicBoom stdout stream writes
the failing send's "Telegram alert error" warning right before the probe's verdict line (shown in a
direct run), and a late flush would make lastLine() parse the pino line. Evidence added to
`findings/AUD-TESTI-035.json` (79f18ff). The rail test file is a rail boundary file: not touched.

## AUD-TX-032 fix (6aa4148): how it works and its proof

`src/utils/nonceAuthority.ts`: a priority-lane acquisition carrying an exit run's ticket
(createNonceLockTicket; only real tickets count, a WeakSet) that releases while the run has not finished
leaves a run hold on the wallet (op `nonce.lock.run-hold`). While any hold is in place a free lock is not
handed to a routine waiter (the stepped-aside holder waits at the routine head as before; a new routine
acquire queues), while priority waiters are served as always, so two anti-rug exits interleave and both
finish before the routine holder resumes. A hold ends at `NonceLockTicket.finish()` (new), at the
acquisition's signal abort (the exit's watchdog), or at WATCHDOG_BUDGET_MS from the run's first priority
request (or its promotion), whichever comes first (`nonce.lock.run-hold.ended`, cause finished | aborted
| bound; bound warns). A ticketless priority op takes no hold. 24-12's lending primitive: the unsettled
grant path is unchanged; a settled grant still "releases as usual", which now includes the taker run's
hold (executor decision D-94). `src/exitEngine.ts`: executeFullSell and executePartialSell finish their
ticket in the finally after releasing the sell lock; on a handoff to a waiting anti-rug dispatch the hold
passes with the sell lock (`SellLockHandoff.run`, `src/utils/exitManager.ts`) and antiRugHandoff finishes
it; the remainder sell's new ticket is finished too.

Test: the claim is fixedBug, correct byte for byte; setup edit: the anti-rug exit is dispatched two of
B's three target blocks into B's attempt (dispatched at the attempt's start, B's window, about 48 s here,
plus the anti-rug sell's own 12 s slot ended 50 ms past the 60 s watchdog whatever the lock did). Plain
cases with mutation REDs: run-hold-bound-watchdog-abort and -no-signal ("the hold has no bound"),
run-hold-two-antirug-exits ("one run's finish ends every run's hold"), run-hold-not-for-ticketless-priority-op
("every priority release holds"). Proof: PROOF PASS provedAt=6aa4148 (RED x2 labelled, GREEN x2 1/1).

## Measured results (trust them, D-61 (f))

- Unit+integration at 9b1de1c's tree: 164 files, 1505/1505, 0 unhandled, no APPROVE-AT-BUY stderr lines.
- Whole realpath suite at 52132eb's tree (before the recordingsGuard repair was committed): 139 files,
  746/747, the one failure being recordingsGuard AC-23 (from fbd5225), repaired in 07fc0a8 (14/14).
  AUD-EXIT-011 pinning set at 9b1de1c: 48 realpath files 202/202 (every scenario, every AUD-EXIT file,
  every file that refuses or leaves approve-at-buy or runs an exit or a fallback).
- Census at 9b1de1c: 25 transaction-signing sites (locked 13, unlocked 12 all in scripts/, unknown 0),
  floor 24 (the Wave C gate ratchets to 25). privateApproval.ts:121 erc20.approve locked (transitive);
  the new fallback approve(0) site locked.
- tsc (3 configs) clean; mock gates 0 violations; red-proof manifest MANIFEST-OK; reason mutant group
  (re-run after fbd5225 updated the multiplier-not-threaded row's find text): all 7 RED-OK lines
  (reason-union-drops-antirug, antirug-gas-dropped x2, gas-on-every-reason, multiplier-not-threaded x2,
  partial-unsubscribes).
- Register checks at 3359d57: check.ts --stage partial, consolidation, triage RESULT PASS fail=0;
  --stage phase24 --through-wave B RESULT PASS fail=0 pending=26; check-commit-taxonomy RESULT PASS;
  check-vi-mock-paths 0 violations.

## Mutation REDs (all run and reverted before their commits; for the SUMMARY)

- AUD-TX-032 plain cases: listed above (each an assertion failure: `expected null not to be null`,
  `expected 1767225600010 to be null`, `expected null not to be null`).
- AUD-EXIT-004: antirug-sell-behind-approve-at-buy under "approve-at-buy's settle never steps aside"
  (`A's anti-rug sell signed within 240 s of the dispatch: expected 0 to be greater than 0`) and under
  "AUD-TX-032's run hold removed" (`expected 5 to be less than 4`: A's sell after B's next approval
  attempt); antirug-takeover-of-stuck-approve-at-buy under "approvePrivatelyLocked ignores the takeover
  grant" (`expected undefined to be defined`: no re-sent approval on the stuck nonce);
  antirug-takeover-of-settling-approve-at-buy-below-ceiling under "approve-at-buy treats
  preempted-by-antirug as a failure and re-sends its approval" (`expected [ {...} ] to deeply equal []`:
  approval.at-buy.failed logged).
- AUD-EXIT-024: normal-token-short-allowance-one-approval under "reset whenever the allowance is
  non-zero and short" (`expected [ false, true ] to deeply equal [ true ]`); unit fallback case under
  "the fallback approval never resets" (`expected [ false ] to deeply equal [ true, false ]`).
- AUD-EXIT-011: unit private-path case under "the private path keeps its pre-approval floor"
  (`expected [] to deeply equal [ '800000' ]`).

## Executor decisions (for the SUMMARY Decisions and STATE)

- D-94 (AUD-TX-032 design): the run hold applies to every release of an unfinished priority exit run,
  not only to a routine holder that stepped aside (the "priority-exit hold that spans its acquisitions"
  the brief names), so no routine op (a new buy included) starts between an anti-rug exit's approval
  check and its sell, bounded by the exit's watchdog; a settled D-57 lending turn releases "as usual",
  so the lender resumes after the anti-rug exit, not between its approval and its sell. Safer for money
  (the anti-rug sell is never held behind a routine op's attempt), matches D-93's "covers every case".
- D-95 (AUD-EXIT-024 at approve-at-buy): approve-at-buy reads no allowance; it estimates the direct
  approval and resets first only when that estimate reverts or fails (with a 0 allowance the direct
  approval estimates for every token, so the outcome per token is the plan's). Reading the allowance
  there, as the plan's text reads, failed 23 of 48 tests in 5 realpath files (the harness answers no
  allowance read for a just-bought token: stray-call failures). Exit-time approvals pass the allowance
  ensureApproval just read (the plan's exact rule: non-zero and short, then estimate).
- (Recorded in commits) The AUD-EXIT-024 fix also covers the public fallback's own approval (the
  finding's evidence names it; public and capped under D-92).
- (Recorded in commits) Test-timing setup edits for the 60 s watchdog: AUD-TX-032's claim and
  AUD-EXIT-004's step-aside case dispatch the anti-rug exit two blocks into the routine attempt.

## New and converted test files (for the SUMMARY's AC-10 heading, with the earlier agents')

New: test/realpath/triage/AUD-BUY-029.test.ts, test/realpath/triage/AUD-EXIT-024.test.ts.
Converted/changed by this executor: test/realpath/triage/AUD-TX-032.test.ts (claim + 4 plain cases),
AUD-EXIT-004.test.ts (5 claims + 3 plain cases), AUD-EXIT-011.test.ts (claim),
test/unit/exitEngine/exitInclusionLadder.test.ts (2 new cases), test/realpath/nonceLock.test.ts,
test/realpath/recordingsGuard.test.ts, the Task 4 setup-edit files listed in fbd5225's body, and the
unit files antiRugReason, failedExitBalanceTruth, exitEngineSell, partialSellDecoupled,
inclusionReconciliation, noDoubleBuyReconcile, deliberateBuyArmMonitoring. The earlier agents' files:
AUD-EXIT-001.test.ts, AUD-EXIT-026.test.ts, AUD-EXIT-006.test.ts (see their hand-offs).

## Other items

- Every warning/error line accounted: the unit `tx.settle.read-failed` warnings come from
  gasMultiplier.test.ts's stub provider (no getBlockNumber; settleUnderLock's documented read-failure
  path, pre-existing); approve-at-buy's contained failure in noDoubleBuyReconcile and
  deliberateBuyArmMonitoring (their approve-less Contract mock) now logs through a promise-returning
  alert mock instead of printing contain()'s escalation-failed line.
- SUMMARY deviations to list: TX032-REVIEW-01.json naming; the two watchdog-timing setup edits;
  drivePublic's gap-aware mining (AUD-EXIT-004.test.ts); the recordingsGuard repair (07fc0a8);
  D-94; D-95; AUD-EXIT-024's fallback site.
- STATE.md: AUD-TESTI-035's line if any; add decisions D-93 (operator), D-94, D-95; the operator items
  to carry (BSC/Base/Arbitrum gas defaults; TELEGRAM_ALLOW_MODE) are unchanged.
- Next decision number: D-96.

## What the next agent must do

1. Task 7 (plan text): write `test/fork/phase24/production-sell-replay.fork.test.ts` (`test(24-16)`)
   with the six cases and the test-only `forkCaptureStrategy`; read the plan's Task 7 read_first list
   first (forkResults.ts, od14-sell-floor-replay.fork.test.ts, d34-taxed-token.fork.test.ts,
   fork-results-extract.ts, the fixtures, privateApproval.ts, exitEngine's builders and
   sellQuoteForFloor/exitLegForReason). If a builder is not exported, export it first in a
   `refactor(24-16)` commit touching only src/exitEngine.ts or src/utils/privateApproval.ts. Run its
   verify (tsc root + tsconfig.fork24.json, the greps, the no-URL run failing by name).
2. The end gate once: `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh B <scratch outdir>`
   in the FOREGROUND-style background+poll pattern (the plan notes' LONG COMMANDS rule). Expect the
   census floor 24 with 25 sites (no drop); check-recordings-compared runs on its run log.
3. Write handoff-c3.md FIRST (commits, what is proven, the gate result, the exact operator command),
   commit it, then return the Task 8 checkpoint with the ONE line from the plan filled in (the
   baseline manifest path from 24-BASELINE.json in both places).
