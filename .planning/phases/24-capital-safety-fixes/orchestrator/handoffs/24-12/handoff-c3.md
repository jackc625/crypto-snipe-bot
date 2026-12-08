# 24-12 running hand-off (executor 4 = continuation 3). READ handoff.md, handoff-c1.md, handoff-c2.md, takeover-design.md, then this.

Plan base 4634e75fd08a6731db882b47b4f14f4e28b91e73. HEAD at stop: 58264ff (unchanged: executor 4 made NO commit).
Tree clean except the never-staged files (.planning/config.json, .planning/state.json, orchestrator/notes/*).
Executor 4 ran 2026-11-18 ~03:00-03:40 UTC.

## Why stopped here
The passthrough commit (AUD-TX-002 fix commit 1) is now COMPLETE and fully green, but it must be followed
IMMEDIATELY by the D-57/D-58 takeover commit (AC-14), and the orchestrator ruled: never stop between the two.
The takeover commit (txSettle lend logic, replacementBid takeover mode, NonceLockScope.op, every exit acquisition
body's takeoverGrant(), passthrough taker pin, bot.ts catch, db.ts takeover tag + intent rule, ~13 cases incl.
KP-takeover) is larger than the context this agent had left after fixing the 38 failing tests. So the passthrough
commit is handed over READY, uncommitted, exactly like executor 3 did: commit it only when you can do the
takeover commit right after it in the same session.

## The ready passthrough commit: p12/wip-passthrough-v2.patch  (REPLACES wip-passthrough.patch; do not use v1)
sha256 5a705ebc3d5a323b2de28e19e1c5b34ef05b2ad554742198b8222e331f3154eb. `git apply` on 58264ff (checked: applies,
round-trip content-identical to p12/wip-files-v2/, 20 files). It is v1 plus every fix below.

### Gates run WITH the v2 patch applied (all on Node 22, full output kept)
- unit+integration: 161 files, 1452/1452 passed, 0 failed (p12/c3-ui.log)
- realpath full: 128 files, 663/663 passed, 0 failed (p12/c3-rp.log)
- tsc x3 clean; check-realpath-mocks 0 violations; check-vi-mock-paths 0 violations (p12/c3-gates1.log)
- census: 24 sites, locked 12, unlocked 12, unknown 0, floor 22, 0 problems -> census-locked-after-passthrough=12
  (append that line to 24-12-SUMMARY.md right after committing; commit the SUMMARY only after the takeover commit)
- update-recordings guard: 154 files scanned, no violation (p12/c3-rec2.log)
- NOT run yet with v2: check-commit-taxonomy (run it after committing), red-proof-conversions --check-manifest
  (passthrough.ts is not a Phase 23 mutant target file; none of the changed src files is on that list).

### What v2 adds over v1 (put these old -> new mappings in the passthrough commit body, with v1's AUD-TX-002 list)
1. src/utils/txSettle.ts log fields renamed for the recording guard (a 64-hex value is allowed only under a named
   hash field, test/realpath/recordingsScan.ts HASH_KEYS): tx.settle.settled `hashes: [...]` -> `signed: [{hash}]`;
   tx.settle.nonce-consumed `ours: hashes` -> `signed: [{hash}]`; tx.replaced.stuck `previousHash` ->
   `prevSignedTxHash`; tx.settle.repriced-landed `original` -> `signedTxHash`. No test read the old names.
2. Unit tests (27 failing in v1): test/unit/bot/deliberateBuyArmMonitoring.test.ts (5), noDoubleBuyReconcile.test.ts
   (13), test/unit/exitEngine/attemptBudget.test.ts (4), noDoubleSellReconcile.test.ts (4): each gets one
   `vi.mock('../../../src/utils/txSettle', ...)` that keeps the real module and replaces settleUnderLock with its
   one outcome that defers to the reconcile ('nonce-consumed', hash null -> the passthrough reports
   nativeConfirmed false, exactly what the rejected stub wait() reported before). Reason (DECISION, record under
   D-68 item 4): their stub chains never mine the send and never advance its nonce, the state in which the real
   settle (correctly, D-05) keeps the lock; these files test the decision AFTER the reconcile (mocked
   reconcileInclusion in the bot files) and the submission counts, not the settle, which is proven on the real
   path (txSettle.test.ts, AUD-TX-002.test.ts). Old -> new: "wait() rejects -> nativeConfirmed false" ->
   "settle returns nonce-consumed -> nativeConfirmed false". Every assertion of those files unchanged; 48/48 pass.
   inclusionReconciliation.test.ts (1): pin `passthrough.wait.timeout` warn -> `tx.settle.settled` info with
   outcome 'mined' and hash STUB_MINED_HASH (the settle reads the status-1 receipt itself, never the wait()).
3. Realpath:
   - test/realpath/harness.test.ts (4 cases, base/arb V2 and V3 public buys): titles "... and tx.wait(3) needs three
     blocks" -> "... and the trades row comes at its first receipt"; old: mine 1, step 8 s, no trades row, mine 2
     more, row; new: step 8 s with the buy unmined -> no trades row; mine 1 -> row (armed()).
   - test/realpath/scenarios/otherRoutes.test.ts: assertRouteLanded public branch: row at or after block
     `block + 2` mined (PUBLIC_CONFIRMATIONS 3, constant removed) -> row at or after the inclusion block mined; two
     titles "... after three confirmations" -> "... at its first receipt"; header comments updated. Recordings
     public-v2-buy, public-v3-buy, public-full-sell re-recorded (the trades row and arming at ~2 s instead of ~8 s,
     plus the tx.settle.settled line; bloXroute recordings unchanged). Their SUSPECT tags unchanged (AUD-TX-002 is
     not in them).
   - test/realpath/triage/fixtures/AUD-EXIT-002-position.ts: waitAntiRugArmed(sc, { cursorAtLeast? }) (default
     unchanged: the head when the wait began). DIAGNOSED: under autoMine the whole buy + arming now runs inside one
     250 ms virtual window, so the arming's backfill seeds its cursor from the block number ethers cached BEFORE the
     send (observed: gap-detected currentBlock 30000000 while head 30000003; the fixture's own comment already
     records this trail as benign, plan 23-05). Callers passing the pre-buy head: test/realpath/ordering/boot.test.ts
     (deliberate-buy case), test/realpath/triage/AUD-EXIT-017.test.ts (baseV3Position). A fresh DB's cursor is 0
     (AUD-ANTIRUG-024's false row), so the wait still holds only once the backfill wrote it.
   - test/realpath/triage/AUD-BUY-001.test.ts (knownBug test of AUD-BUY-001; its claims untouched):
     (a) setup fact "the child's logs eth_subscribe for the pair reached the loopback socket" -> "the child's WS
     reached the loopback socket (an eth_subscribe at lb.wsUrl) AND its log has antirug.listener.subscribed on base
     with addresses >= 1". DIAGNOSED: the script now reaches process.exit(0) right after arming, before ethers
     flushes the queued logs eth_subscribe (observed: only newHeads at the loopback). The protection dying with the
     script is AUD-BUY-001 itself. (b) liveMarket() declares `node.setRead(sc.token, 'allowance(address,address)',
     REVERT_EMPTY)`: the restarted bot's resumed exit monitor fires its stop-loss on its first poll at HEAD too
     (observed at HEAD with the old passthrough: exit.trigger.stop-loss + exit.worker.enqueued, then one balanceOf
     read and nothing more inside the window); with v2 the exit goes on to read the token's allowance, which the table
     did not answer (stray). The answer given is the one the stray got (a revert with no data), now declared, so the
     exit fails as before and signs nothing. NOT ESTABLISHED: why at HEAD that exit stopped after balanceOf inside
     the 5 s drain window (a lock wait or the watchdog are candidates). Do not dismiss: either diagnose it or
     register it as a test-infrastructure candidate (your grade, owner Phase 29 unless the cause is this phase's
     code) and say so in the SUMMARY. The file's own header comment had predicted "extend the table then".

### Still true from executor 3 (handoff-c2.md): signature settleUnderLock(sent, signer, ctx, leg, opts); OPERATOR NOTE
about the 60 s same-calldata resend on Base/Arbitrum; health stuckWallets; AUD-TX-002 claim conversion and its list.

## Next (executor 5)
1. `git apply p12/wip-passthrough-v2.patch` on 58264ff; re-read src/utils/txSettle.ts and passthrough.ts (applied).
2. Prepare the takeover (takeover-design.md) IN THE WORKING TREE FIRST, on top of the applied patch, until its cases
   pass; only then commit the passthrough commit (by pathspec: the 20 files of the patch) and the takeover commit
   back to back. (Alternative if you prefer committing first: be sure you have the context for the takeover.)
   Plan text for both commits: 24-12-PLAN.md Task 10 action, paragraphs "behavior(24-12), Fixes: AUD-TX-002 (OD-54,
   OD-17, D-04, D-05...)" and "(1) Settle side ... (3) Buy side ... Cases." (lines ~377-382).
3. Then AUD-TX-002 proof, Tasks 11-12, D-68 end steps, SUMMARY (all items from all four hand-offs), STATE/ROADMAP.
New/converted test files for 24-15's AC-10 list (add to the earlier lists): test/realpath/harness.test.ts (4 cases
changed), test/realpath/scenarios/otherRoutes.test.ts (3 changed), test/realpath/ordering/boot.test.ts (1),
test/realpath/triage/AUD-EXIT-017.test.ts (2), test/realpath/triage/AUD-BUY-001.test.ts (setup facts), the five
unit files above, test/integration/api/health.test.ts (+1, v1).
Useful: p12/lib.cjs edit(); p12/pin.sh; full logs of this agent's runs: p12/c3-*.log.
