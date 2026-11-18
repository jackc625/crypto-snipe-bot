# D-57/D-58 takeover commit: design notes from executor 3 (read after handoff-c2.md)

Signature in force (census-driven, plan's own fallback): settleUnderLock(sent, signer, ctx, leg, opts).
ctx = { chain (StrategyChainConfig & displayName?/blockTimeMs?), httpProvider, log? }. The signer MUST be passed
as an identifier or property path (wallet, ctx.wallet): the census does not follow object literals.

## Settle side (src/utils/txSettle.ts)
- opts gain kind 'buy'|'approval'|'sell', token, spender?, priorHashes?, antiRugUpgraded? {requested(), whenRequested()}.
- export TAKEOVER_ELIGIBLE_OPS = new Set(['antirug.approve','antirug.sell']) (ReadonlySet) and isTakeoverEligibleOp(op).
- the loop's `await sleep(pollMs)` becomes `await Promise.race([sleep(pollMs), scope.whenYieldRequested(isTakeoverEligibleOp),
  opts.antiRugUpgraded?.whenRequested()])` when leg !== 'antirug-sell' (scope = currentNonceLockScope(signer.address),
  read once at start; assert non-null). A fresh whenYieldRequested promise per iteration is fine (listeners dropped on release).
- at the top of each iteration AFTER the receipt/nonce reads (a mined hash always wins):
  if leg !== 'antirug-sell' and (scope.priorityWaiterOps().some(isTakeoverEligibleOp) or antiRugUpgraded.requested()):
  compute takeover bid: replacementBid(lastBid, market, antirugCeilings, feeMarket, { takeover: true }).
  * Task 7's replacementBid gets the 5th param mode {takeover:true}: totalWei = anti-rug ceiling; tip cap = max(sell tip
    ceiling, bumped(previous tip)) (tip lifted only as far as the bump needs). Keep the 9n/8n factor in that one function.
  * antiRugUpgraded.requested() && valid -> return { kind: 'antirug-takeover-due', grant: payload } (not lent).
  * eligible waiter && valid -> takenBy = scope.priorityWaiterOps().find(isTakeoverEligibleOp);
    result = await scope.lendToPriority({ nonce, payload }, isTakeoverEligibleOp). Then re-read own hashes' receipts,
    the taken hash's receipt (result.status==='taken'), latest nonce. Own receipt -> its outcome. Taken hash mined ->
    { kind:'preempted-by-antirug', nonce, cancelledHashes: hashes, takeoverHash, takenBy } + clear stuck + ONE alert
    op tx.preempted.antirug (names nonce, cancelled hashes + owner op, takeover hash, anti-rug op, token).
    'unused' -> keep settling (ladder or quarantine). Re-lend only when an eligible op queues again.
  * not valid (case ii) -> no lend, no replacement of our own; only after the wait bound elapsed with no valid
    replacement: markWalletStuck(... ownerOp, takeoverBlocked: true) + tx.stuck.antirug-blocked alert (<= 1 per
    10 x bound per waiting position).
- payload = { previousBid: lastBid, feeMarket, ceilings, hashes: [...hashes, ...priorHashes], kind, token, spender,
  ownerOp: scope.op (add readonly `op` to NonceLockScope, additive), recordSigned(hash, nonce) => opts.onSigned?.(hash,
  nonce, { takeover: { by: takerOp } }) } (validity type gains takeover?: { by }).
- leg === 'antirug-sell': never lend, never race whenYieldRequested; its own ladder under the anti-rug ceiling. Stuck
  mark: takeoverBlocked true only in the ceiling-blocked branch (bound elapsed, no valid replacement); tx.stuck.antirug-blocked
  only then and only if an eligible op is queued. takeoverBlocked back to false after a valid replacement is signed.
- StuckWalletMark gains ownerOp, takeoverBlocked (health shows them; update the integration health case + txSettle (9)).

## Taker side
- every exit acquisition body (src/exitEngine.ts: ensureApproval wraps at fullSellLocked x2, submitPrivateSell body,
  executePublicFallbackSell approve + swap bodies, executePartialSell's three bodies) FIRST statement:
  `const grant = currentNonceLockScope(ctx.wallet.address)?.takeoverGrant() ?? null;`
- with grant: latest nonce > grant.nonce -> grant.settle({status:'lost-race'}) and continue normally. Else the first tx
  this acquisition signs uses nonce grant.nonce and fee >= takeover bid (re-evaluated per attempt, <= anti-rug ceiling),
  recordSigned before send, log tx.takeover.signed; its settle watches priorHashes: own receipt -> settle taken; prior
  receipt -> settle lost-race, log tx.takeover.lost-race, re-sign on the next nonce with the normal anti-rug bid.
  Allowance already sufficient in the approval wrap -> leave the grant unsettled (finishTakerTurn returns it).
- strategy input: BroadcastHandle.takeover { nonce, previousBid, ceilings, priorHashes, recordSigned }. Passthrough
  (Task 10's claims run on base = passthrough): pin a.nonce, floor the bid with replacementBid(..., {takeover:true}),
  below bump -> not sent (tx.takeover.below-bump), pass priorHashes to its settleUnderLock (leg 'antirug-sell').
  Flashbots taker = Task 11 claim; bloXroute taker = Task 12 plain case (wire them in the commits that prove them, or
  here; either way note it).
- the passthrough buy's settle passes kind 'buy', token; maps 'preempted-by-antirug' to a thrown
  NonceLockError('NONCE_LOCK_PREEMPTED', ..., cause { via: 'nonce-takeover', nonce, cancelledHashes, takeoverHash }).
  Check submitWithReconciliation re-throws NonceLockError unchanged.

## Buy side (src/bot.ts, src/utils/db.ts)
- 24-05's buy-handler NONCE_LOCK_PREEMPTED catch: no alert of its own when cause.via === 'nonce-takeover'; intent
  resolved not-landed with resolution_reason 'preempted-by-antirug: <takeover hash>'; claim released in finally (24-10).
- appendIntentHash accepts tag takeover: { by }; SignedAttempt gains takeover?: { by }; the one intent-outcome rule
  (live chain truth and reconcileBuyIntents): a receipt for a takeover-tagged hash with none for the intent's own hashes
  -> not-landed (preempted-by-antirug: <hash>), never a trades row, never landed-not-ours.

## Harness facts learned
- A same-calldata replacement of a snipe buy at the 60 s bound REVERTS (bot.ts SNIPE_DEADLINE_SEC 60; the harness V3
  router checks the multicall deadline, world.ts:1036 'Transaction too old'; V2 :974 'EXPIRED'). It settles the nonce
  like a cancel; the buy intent resolves reverted. Plan below-ceiling takeover claims run BEFORE the 60 s bound, fine.
- neverMine(hash) + mine({include:[hash]}) throws. Mine blocks with explicit include lists instead.
- Test edit scripts: never put backticks in an unquoted bash heredoc; use the Edit tool or a quoted heredoc ('EOF').
- The secret-read guard refuses any Bash command whose TEXT names .env files other than as `test/.env.test` in some
  forms; edit .env.example / test/.env.test with the Edit tool.
