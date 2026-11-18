# 24-12 running hand-off (executor 5 = continuation 4). Read handoff-c3.md and takeover-design.md first, then this.

Plan base 4634e75fd08a6731db882b47b4f14f4e28b91e73. HEAD at stop: 58264ff, the same as before: executor 5 made NO commit.
The tree is clean except the never-staged files (.planning/config.json, .planning/state.json, orchestrator/notes/*).
Executor 5 ran on 2026-11-18, about 03:40 to 04:15 UTC.

## Why I stopped here
The source side of the D-57/D-58 takeover is complete and green, and so are 8 new txSettle.test.ts takeover cases.
Still missing: the AUD-TX-002 labelled claims and plain cases on the real exit path, KP-takeover, the mutation REDs
and AUD-TX-002's `fixed` record. They do not fit in the context I have left. CONTINUATION 4 says never commit only
the first of the two AUD-TX-002 commits, so nothing is committed. The work is saved as checked patches.

## The patches (both checked to apply on 58264ff; the round trip matches the copies except for line endings: git autocrlf)
- p12/wip-passthrough-v2.patch: AUD-TX-002 commit 1, unchanged from executor 4 (sha256 5a705ebc...). Apply it FIRST.
- p12/wip-takeover-c4.patch: AUD-TX-002 commit 2 on top of v2 (sha256 56a20334fd0a0a0daa74676e6f5885d25746fe5497001d121c0b35f8e5d1ebcd),
  13 files, +755/-34. Full file copies of the combined tree: p12/wip-files-c4/.
- p12/wip-combined-c4.patch = v2 + takeover in one patch (sha256 28e8b853...), only for checking.
To commit: apply v2, commit commit 1 by pathspec (its 20 files); apply the takeover patch, finish the tests, then commit
commit 2 right after. Nothing goes between the two commits. The census line goes into the SUMMARY only after both.
(I checked the split in a throwaway detached worktree under p12/wt-check, using `git add -A` and `commit --no-verify`
there. That commit is dangling and on no branch; the worktree is removed.)

## What the takeover patch contains (put this in the commit body)
- reconciliation.ts replacementBid(prev, market, ceilings, feeMarket, mode = {}): with `mode.takeover`, the tip cap is
  max(sell tip ceiling, bumped previous tip), capped by maxFeePerGas. The bump factor stays only here.
- nonceAuthority.ts (additive): NonceLockScope.op; StuckWalletMark gains ownerOp and takeoverBlocked (both required fields).
- txSettle.ts: TAKEOVER_ELIGIBLE_OPS = {antirug.approve, antirug.sell}, isTakeoverEligibleOp, TakeoverPayload,
  takeoverPayloadOf, currentTakeover(wallet), settleTakeover. New options: kind, token, spender, priorHashes,
  antiRugUpgraded. onSigned validity gains takeover {by}. New outcomes: preempted-by-antirug, lost-race (a taker's prior hash
  mined), antirug-takeover-due. The loop: chain truth first (own hashes, prior hashes, takeover hashes, then the
  consumed-nonce scan). Then, when the leg is not antirug-sell and an eligible op is queued or the upgrade is
  requested, it computes takeoverBid() (replacementBid takeover mode under the anti-rug ceilings): upgraded ->
  antirug-takeover-due; an eligible op queued -> lendToPriority, then `continue`. A below-bump bid after the bound
  marks takeoverBlocked true and alerts tx.stuck.antirug-blocked (rate-limited per waiting op). With no eligible op
  queued, the normal ladder runs. It is skipped once a taker has signed on the nonce, so an anti-rug transaction is never outbid.
  sendReplacement re-checks for an eligible waiter synchronously before it signs. Every lendable wait races sleep,
  whenYieldRequested(isTakeoverEligibleOp) and whenRequested(); a wait never races while an eligible op is already
  queued, which would busy-loop. On the antirug-sell leg, a ceiling-blocked tryReplace marks takeoverBlocked true;
  other legs mark false. A signed replacement re-marks false. preempted: the stuck mark is cleared with NO recovered
  alert, then ONE alert `TX TAKEN OVER BY ANTI-RUG` (op tx.preempted.antirug).
  Without a lock scope (bare strategy calls in unit tests), nothing is lent and sendReplacement refuses as before.
  I relaxed my own first version, which threw: it broke integration/mevStrategies.test.ts.
- types.ts: BroadcastHandle.token, BroadcastHandle.takeover (TakeoverInput), SignedAttempt.takeover.
- passthrough.ts: the submit is split into submit + signAndSettle(a, tk). With a takeover input and a.nonce ==
  tk.nonce, the bid comes from replacementBid takeover mode (below the bump: tx.takeover.below-bump, a throw, nothing
  signed). The transaction is signed, then tk.recordSigned, then broadcast (log tx.takeover.signed). Its settle gets
  priorHashes. Outcomes: mined or reverted -> tk.settle taken; lost-race -> settle lost-race, log tx.takeover.lost-race,
  re-sign at the re-read nonce with no takeover; preempted-by-antirug -> throw NonceLockError PREEMPTED with cause
  {via:'nonce-takeover', nonce, cancelledHashes, takeoverHash}; antirug-takeover-due -> a programming-error throw. When
  a.nonce > tk.nonce before signing, it settles lost-race. The buy settle passes kind 'buy' and token.
- txManager.ts escalatePrivateSell gains an 8th param, takeover, which goes into the handle.
- exitEngine.ts: every acquisition body reads `currentTakeover(ctx.wallet.address)` FIRST, whatever its reason. That
  covers both fullSellLocked approval wraps, submitPrivateSell, the public fallback approval and swap, and the three
  partial-sell bodies. sendAsTakeover(ctx, t, build, token, what):
  * an uncached eth_getTransactionCount above grant.nonce -> settle lost-race, sign normally;
  * a strategy other than passthrough -> log tx.takeover.not-wired, leave the grant unsettled (Flashbots and bloXroute
    takers belong to Tasks 11 and 12; in this commit only passthrough chains lend, because only passthrough settles);
  * otherwise sendTxWithRetry(build, ctx, 0, ..., {leg:'antirug-sell', takeover}).
  ensureApproval(token, spender, amount, owner, ctx?, takeover?, tokenAddress?) takes FLAT params: an object literal
  made the census read 7 sites unknown. When the allowance is sufficient, it signs nothing and leaves the grant
  unsettled. The takeover approval goes through the strategy (passthrough signTransaction, an existing site) so its
  hash is recorded before the broadcast; a contract-method call cannot record before broadcast.
- bot.ts: handle.token = intent.token; onSigned appends the takeover tag; reportBuyPreempted sends no alert when
  cause.via is 'nonce-takeover'; decideIntent: a takeover-tagged hash with a receipt (any status), and no receipt for
  the intent's own hashes, -> not-landed 'preempted-by-antirug: <hash>'. This check comes BEFORE the balance check and
  the landed-not-ours scan, and serves live and boot. db.ts needs no change: 24-10 already accepts the takeover tag in
  IntentSignedHash and appendIntentHash.
  The intent is resolved by the live chain-truth path (settleSnipeAfterError -> decideIntent), not in the
  submitBuyTx catch (DECISION: one owner of the resolution; the catch would double-resolve).
- Unit test changes (meaning kept): 4 exit unit files whose vi.mock of nonceAuthority had no currentNonceLockScope get
  `currentNonceLockScope: () => null` (no scope, so no grant, so the path they test): antiRugReason, exitInclusionLadder,
  failedExitBalanceTruth, exitEngineSell. antiRugReason Test 3b: escalatePrivateSell arity 7 -> 8, call[7] undefined.

## Gates run on the combined tree (Node 22, full logs in p12/c4-*.log)
- unit+integration: 161 files, 1452/1452 (c4-ui3.log). This run was BEFORE the last tweak, which made
  sendAsTakeover's nonce read uncached; only a grant reaches that line. Re-run it.
- realpath: txSettle.test.ts 17/17 (c4-rp4.log, 7.1 s). Earlier: txSettle, AUD-TX-002, nonceLock and AUD-EXIT-010,
  4 files passed (c4-rp1.log, before the new cases).
- tsc x3 clean; check-realpath-mocks 0 violations; census 24 sites, locked 12, unknown 0, 0 problems (the same as after
  the passthrough commit: no new site); the bump-literal guard on txSettle.ts is 0.
- NOT run: the full realpath suite with the takeover code, check-vi-mock-paths, taxonomy (after the commits).

## New txSettle.test.ts cases (describe 'settleUnderLock D-57 / D-58 takeover'). Each needs its mutation RED in the SUMMARY (not run yet)
lend within one wake (mutation: the branch waits for the next block only); lost race (mutation: a lost race reads as
preempted); unused grant (mutation: an unused grant returns preempted); ineligible test.priority-other (mutation:
eligible accepts every op); antirug-sell leg not lent (mutation: the leg check dropped); healthy antirug-sell settle
(mutation: the wait-bound gate dropped); antiRugUpgraded -> antirug-takeover-due (mutation: the option read only in the
ceiling branch); TAKEOVER_ELIGIBLE_OPS == nonceLockOptsForExit anti-rug ops.
NOTE: the healthy case expects ownerOp 'unnamed'. The test lock has no op name, so the scope op is 'unnamed'.

## Still to do (executor 6), plan Task 10 "Cases" (24-12-PLAN.md line 382)
1. AUD-TX-002.test.ts: fixedBug claims antirug-waits-behind-ceiling-stuck-buy (+ -legacy),
   antirug-behind-unreplaceable-stuck-nonce-silent, antirug-takes-settling-buy-below-ceiling (+ -legacy), plus the
   plain cases lost-race (real exit path), healthy-antirug-settle-not-blocked and promoted-routine-exit-takes-settling-buy.
   All of them need a passthrough chain with TWO tokens on one wallet: held position T plus a snipe of U. The existing
   second-launch fixture (fixtures/AUD-TX-003-second-launch.ts) is ETH V2 (Flashbots) only. Base V2 buys fail
   (AUD-BUY-016), so it must be base V3, which needs a new base-V3 second-launch fixture in test/realpath/triage/fixtures/ (allowed:
   a new file beside its tests, not the harness). Legacy variants: there is no legacy passthrough chain. Options: a BSC
   scenario with its ctx strategy swapped to passthrough, or base with gas.type 'legacy' plus node.setFees({legacy}).
   Decide it under D-68 item 4 and record the decision.
   Anti-rug fires through src/anti-rug/exitTrigger.ts: reuse fixtures AUD-EXIT-014-rug.ts pullV3Liquidity and
   AUD-ANTIRUG-003-live.ts. The T exit's first acquisition is its approval wrap (no approve-at-buy until 24-16), so the
   approval is the taker, through sendAsTakeover -> passthrough.
2. buyIntentKillPoints.test.ts KP-takeover (24-10's pattern).
3. Mutation REDs. The pre-takeover RED is `git revert --no-commit <takeover sha>` in a scratch worktree.
4. AUD-TX-002 `fixed` record (set-triage or the plan's record step) in the takeover commit; the census line after both commits.
Then everything from CONTINUATION 4 step 3 onward (the AUD-BUY-001 anomaly, Tasks 11-12, the flip gate, the end gate,
SUMMARY, STATE/ROADMAP).

## SUMMARY items added by executor 5 (carry them with the earlier hand-offs' items)
- D-68 item 4 decisions:
  (a) The takeover approval and the fallback-swap takeover go through the chain strategy (passthrough), so the hash is
      durable before the broadcast and no new signing site is added. A contract-method call cannot record before broadcast.
  (b) Flashbots and bloXroute takers are not wired in this commit (tx.takeover.not-wired leaves the grant unsettled).
      Only passthrough chains settle public transactions, so only they lend.
  (c) The intent is resolved preempted-by-antirug by decideIntent (live and boot), not in the submitBuyTx catch.
  (d) tx.stuck.antirug-blocked is rate-limited per waiting op name, and names the waiting op. The waiting exit's token
      is not visible to the lock, so its own watchdog alert names it. The plan says "per waiting position" and "the
      waiting op and token": a narrower reading, recorded.
  (e) settleUnderLock without a lock scope lends nothing and keeps sendReplacement's refusal (unit callers).
  (f) ensureApproval takes flat params, for the census.
  (g) The settle's stuck mark always carries ownerOp and takeoverBlocked: StuckWalletMark fields are required, and
      the integration health case must still pass. It passed in c4-ui3, but its markWalletStuck call
      (test/integration/api/health.test.ts:174) omits the two fields, which is a type error that Vitest does not
      check. Add `ownerOp: 'test', takeoverBlocked: false` to that call and to its expected body.
- New and converted test files for 24-15's AC-10 list: test/realpath/txSettle.test.ts (8 new cases),
  test/unit/exitEngine/antiRugReason.test.ts, exitInclusionLadder.test.ts, failedExitBalanceTruth.test.ts,
  test/unit/exitEngineSell.test.ts (scope stub).
