# 24-16 hand-off c1 (second executor, continuation 1, 2026-11-19): stopped at a D-STOP-THE-LINE checkpoint in Task 4

Why I stopped: Task 4's plain case `antirug-sell-behind-approve-at-buy` showed that the plan's premise
"approve-at-buy's private settle steps aside like a routine sell, so an anti-rug sell waits at most one
attempt window" is false, because of a defect in the existing 24-05 lock behavior. I registered it as a
NEW S1, AUD-TX-032 (RED committed in b4b816d), and stopped (D-STOP-THE-LINE; D-68: a new S0/S1 and an
overturned plan premise are STOPs). Nothing of Task 4's fix is committed; the full work in progress is
saved as `task4-wip-c1.patch` in this folder (it supersedes `task4-wip.patch`; `git apply --check` passes
at b4b816d). `src`, `scripts`, `dashboard` are clean.

## Plan base and gates

- Plan base (the ONE flip gate at the end): `98059ff3748707d2efc347b529ac9bc706fc42d3`. Not run yet.
- End gate `wave-gate.sh B` not run yet. Proof records go to `proofs/wave-C/`.

## Commits by this executor (all unpushed)

| sha | what |
|-----|------|
| f99760b | docs: operator ruling D-92 recorded (24-CONTEXT.md after D-70; reviews/FALLBACK-APPROVAL-REVIEW-01.json) |
| be9ea85 | docs: TESTI ledger re-audit row for test/.env.test's EXIT_NULL_QUOTE_ALERT_COUNT line (881fb95 had left `check.ts --stage triage` FAIL: "audited at its last-change SHA 881fb95"; PASS after) |
| b4b816d | test: AUD-TX-032 RED + registration (finding, ESC-TX-02, TX ledger row, sweep cells C07/C14, AUDIT-FINDINGS.md re-rendered) |

Earlier (first executor): f7af77c, 881fb95 (Fixes AUD-EXIT-001), c579254 (proof), b1f0cdf, a5524de,
2f2aa57 (Fixes AUD-EXIT-026), 7e5126a (proof), 240cd13 (Fixes AUD-EXIT-006), d3327de (proof), a115c03
(AUD-EXIT-004 RED claims), 60a9a00 (hand-off 1). Findings fixed so far: AUD-EXIT-001, AUD-EXIT-026,
AUD-EXIT-006, each PROOF VALID (first executor). Census at the first executor's last code commit: 24/12/12/0, floor 24.

Register checks at b4b816d: `check.ts --stage partial`, `consolidation`, `triage` PASS fail 0;
`--stage phase24 --through-wave B` PASS fail 0 pending 30; both mock gates 0 violations;
`check-commit-taxonomy` PASS.

## AUD-TX-032 (the stop)

Mechanism (code at be9ea85): `src/utils/nonceAuthority.ts` stepAsideFor hands the lock to the priority
head and re-queues the routine holder at the HEAD of the routine queue; when that priority op releases
with no other priority waiter queued, the lock goes straight back to the routine holder. An exit takes
the lock twice (`src/exitEngine.ts`): its approval wrap (`nonceLockOptsForExit(reason, 'approve')`, signs
nothing when the allowance is in place) and then its sell (`nonceLockOptsForExit(reason, 'sell')`), whose
acquisition queues only after the wrap released. So a routine private sell escalation (24-05's
sellBoundary) that steps aside serves only the anti-rug exit's approval wrap, resumes, and signs its next
attempt; the anti-rug sell waits that attempt (~36-51 s) and the exit's 60 s watchdog ends it with no
sell (`antirug.exit.bounded-abort`). With AUD-ANTIRUG-004 open (no retry until 24-19), nothing then sells
the rugged position.

RED test (committed, passes at b4b816d): `test/realpath/triage/AUD-TX-032.test.ts`, claim
`antirug-sell-waits-routine-next-attempt`. Measured trail in the Task 4 work in progress (approve-at-buy
of token B in place of B's routine sell): `antirug.exit.dispatch > mev.escalation.step-aside >
nonce.lock.step-aside > nonce.lock.step-aside.resumed > exit.full.submitted > mev.escalation.resumed >
mev.reconcile.not-landed > nonce.lock.wait-aborted > exit.full.failed > antirug.exit.bounded-abort`.

Approve-at-buy makes the "allowance in place" case the normal one, so with Task 4 as planned an anti-rug
exit of one position right after any other buy (whose approval bundle misses a slot) can fail.

## Task 4 work in progress (task4-wip-c1.patch): what it contains and what was measured

Source (src/bot.ts, src/exitEngine.ts, new src/utils/privateApproval.ts): the first executor's WIP plus
one log op `approval.at-buy.start` (bot.ts approveAtBuy, emitted when approve-at-buy starts, with
token, tradeId, spender, amount); D-92 is what the WIP already does (the fallback's approval public and
capped by publicFeeOverrides). tsc clean on tsconfig.json with it.

Tests (all in the patch):
- Unit: antiRugReason, failedExitBalanceTruth, partialSellDecoupled get a sufficient allowance (not
  about approvals); exitInclusionLadder's mocked lock has a scope inside withNonceLock and Test 6 counts
  the private-leg approval through the tx manager (leg 'sell') and the fallback's public approval once
  (was: two public approves); inclusionReconciliation D-RECORD-REAL-HASH counts buy sends by leg 'buy'
  and asserts the two approve-at-buy sends on 'sell'. Those 5 files: 42/42. NOT yet diagnosed: in the
  one parallel unit+integration run with the WIP (164 files, 1503 tests, 16 failed: the 15 above plus
  this), `test/unit/rails/dotenvSrcSkip.test.ts` "(f) production path without VITEST" failed at 7.8 s;
  alone it passes. Re-run the full unit+integration projects; if it fails again, read its message (my
  run's output had been filtered) and diagnose it before going on (operator rule 4).
- Realpath fixtures (test/realpath/triage/fixtures/, not the harness):
  - AUD-EXIT-002-position.ts: `waitAntiRugArmed(sc, { approveAtBuy: 'settle' | 'leave' })` (default
    settle) and `settleApproveAtBuy(sc, { fromLog })`: steps up to 500 ms for `approval.at-buy.start`,
    lands each started approval (public: next block; bundle: 12 s after first seen, in a target block;
    bloXroute: 12 s), returns when each ended (`approval.at-buy.settled` | `.preempted-by-antirug` |
    `.failed`); after a failure it steps 500 ms so ethers' 250 ms request cache cannot answer the exit's
    identical approve estimate. `refuseApproveAtBuy(sc)` for tests that need an exit-time approval or a
    quiet wallet: Flashbots `failNext('eth_callBundle', after start)`, bloXroute `failNext('eth_call',
    approve)`, passthrough `failNext('eth_estimateGas', approve)` (the private strategies use the chain
    maxGasLimit, so they never estimate an approve).
  - AUD-EXIT-001-sell-path.ts: `landPrivateApprovals(sc, firstSeen)`, used by landNextSell and
    driveExits (any private approve of the token lands one slot after first seen).
  - AUD-API-001-dashboard-sell.ts driveChain: 'miss' means sells miss; an approve still lands.
- Test-setup edits (no claim, correct or actual text changed; listed for the wave gate's
  assertion-edit review): harnessCapture (settle at the end of the three driveBuy tests), riskAndFees
  (buy route counts exclude the approve-at-buy bundle, which is asserted separately), otherRoutes (an
  `approve(address,uint256)` read answering true on the scenario token), AUD-EXIT-001 (the no-sell-quote
  alert window opens before the urgency trigger), AUD-EXIT-003 (snipeAndArm leaves approve-at-buy for the
  drivers; the null-quote case settles it after installSellPath), AUD-EXIT-011 (the holder's transfer is
  sent at the first private sell attempt instead of at the private-leg approve, which approve-at-buy
  removed; knownBug still reproduces), AUD-EXIT-014 (refuseApproveAtBuy in parkedRoutineExitThenRug and
  the queued case; their approvals are bundles now; the hold arms after the approval mined;
  same-token-antirug-upgrades-routine-exit lands every bundle except the routine in-flight attempt,
  which before D-31 missed on its own because a public approve left it signed on a stale head),
  AUD-TX-002 (the AUD-EXIT-009 approval-wait claim and its control moved to base V3, passthrough, where
  the exit-time approval is still the public settle, claim text unchanged; refuseApproveAtBuy in heldT,
  heldTAndSettlingU, heldTAndDeliberatePublic(allowanceInPlace false); heldU answers U's approve read
  and waits for U's approve-at-buy; the ETH approval-takeover case retitled "private-route ...", its
  approval route 'bundle'), AUD-TX-012 and AUD-TX-031 (refuseApproveAtBuy), AUD-ANTIRUG-004 (refuse,
  and the escape's refused approval is now its relay simulation, not eth_sendRawTransaction),
  nonceLock (refuse in the short-allowance AC-24 case).
- AUD-EXIT-004.test.ts rewritten: the Phase 23 test split into three fixedBug tests (each with
  { timeout: 120_000 }, 16.5 s alone), claims 4 and 5 converted, `// closes-finding` markers, and the
  three plain cases.
- Measured with the patch: every file above green in subset runs (AUD-TX-002 24/24, AUD-EXIT-014 7/7,
  AUD-EXIT-003 4/4, AUD-TX-012 + AUD-TX-031 10/10, AUD-EXIT-011 1/1, nonceLock + AUD-ANTIRUG-004 green,
  AUD-EXIT-001 + harnessCapture 35/35, plus AUD-DB-001/-002/-003/-013, AUD-API-001/-016/-017,
  amountReaders, AUD-EXIT-006/-007/-008/-010/-015/-017/-022/-026/-027, AUD-TX-003/-029, buyClaim);
  scenarios: 19 recording diffs only (re-record them: the 12 tagged AUD-EXIT-004 plus bloxroute-v2-buy,
  bloxroute-v3-buy, public-v2-buy, public-v3-buy, fee-gas-eth-v2, -reserve-above, -legacy; not yet
  re-recorded, inspect one diff first). AUD-EXIT-004: claims 4 and 5 and the two base takeover cases
  passed; the three split tests passed alone once given 120 s; `antirug-sell-behind-approve-at-buy`
  FAILS (AUD-TX-032). No full realpath run with the whole patch yet; no mutation REDs yet.

## What the continuation agent must do (after the operator's ruling on AUD-TX-032)

1. Record the ruling (24-CONTEXT.md next D number D-93; ESC-TX-02 operator fields; a review record).
2. Apply `task4-wip-c1.patch`; then, if the ruling puts AUD-TX-032's fix in 24-16, land that fix in its
   own `behavior(24-16)` commit with `Fixes: AUD-TX-032` (it must not share AUD-EXIT-004's commits; it is
   not on OD-37) BEFORE the AUD-EXIT-004 fix commit, convert its test, prove it, then finish Task 4:
   full realpath run, the three mutation REDs (`approve-at-buy's settle never steps aside`: drop
   `sellEscalation` in approvePrivatelyLocked; `approvePrivatelyLocked ignores the takeover grant`: drop
   its takeover branch; `approve-at-buy treats preempted-by-antirug as a failure and re-sends its
   approval`), re-record the 19 recordings and remove AUD-EXIT-004 from the 12 SUSPECT tags, set-triage
   fixed, census (privateApproval.ts sites must be locked), the AUD-EXIT-004 commit (`Fixes:
   AUD-EXIT-004`, OD-37, D-31, D-17, D-57 with OD-17 and OD-54, D-92), its proof.
3. Then Tasks 5-7, the one flip gate (`--head --since 98059ff`), the end gate if Task 9 will change no
   code, and the Task 8 operator checkpoint (handoff-c2.md first), as the dispatch notes say.

Operator items to carry: BSC/Base/Arbitrum gas defaults; TELEGRAM_ALLOW_MODE in the real .env.
Next decision number: D-93.
