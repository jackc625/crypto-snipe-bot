# 24-12 running hand-off (executor 6 = continuation 5). Read handoff-c4.md, handoff-c3.md, takeover-design.md first.

Plan base 4634e75. HEAD at stop: 52ff220 (UNPUSHED; `git branch -r --contains HEAD` prints nothing).
Tree clean except the never-staged files. Executor 6 commits on top of 58264ff:
- d472c5c test(24-12): AUD-TX-002 RED, five D-57/D-58 takeover claims (knownBug; reproduced; c5-red-full.log 11/11).
  This commit LACKS the Co-Authored-By / Claude-Session lines (not amended, by rule) -> SUMMARY ISSUES.
- b0b4ac3 docs(24-12): AUD-TX-002 takeover claims confirmed (set-triage phase 24; note keeps the Phase 23 text).
- 57cb7bb behavior(24-12) AUD-TX-002 fix 1: wip-passthrough-v2.patch + the two below-ceiling knownBug claims'
  observed values updated to what the passthrough-only tree does (buyReplacementsSignedAfterQueue 1, intent
  reverted, claim released; the anti-rug still signs nothing on the buy's nonce). Census after it:
  24 sites, locked 12, unknown 0 -> SUMMARY line `census-locked-after-passthrough=12` (NOT written yet: write it
  when the SUMMARY is created; the stub was not committed so HEAD stays the takeover commit).
- 52ff220 behavior(24-12) AUD-TX-002 fix 2: wip-takeover-c4.patch + the five claims converted to fixedBug + three
  plain cases (lost race via the real exit path, healthy-antirug-settle-not-blocked, promoted-routine-exit-takes-
  settling-buy) + KP-takeover (buyIntentKillPoints.test.ts, IN PROCESS: restartGraph on a temp-file DB then
  reconcileBuyIntents; decision recorded below) + health test ownerOp/takeoverBlocked + AUD-TX-002 set-triage
  fixed (proof path proofs/wave-B/AUD-TX-002.json) + a comment reworded so the txSettle bump guard reads 0.
  Gates at 52ff220: unit+integration 161 files 1452/1452 (c5-ui.log); realpath FULL 128 files 680/680 in 2m45s
  (c5-rp-full.log); verify set 5 files 76/76 (c5-verify.log); env tests 16/16; tsc x3; mock gates 0; census 24/12/0;
  manifest OK; check-commit-taxonomy PASS.

## WHY STOPPED: the AUD-TX-002 R2 proof fails, for a test-structure reason only (checkpoint returned)
revert-proof AUD-TX-002 at 52ff220: RED twice fails on all six labelled claims (good) BUT also on the three plain
cases (they guard the takeover, so they fail with it reversed) -> "unlabelled failures (AC-09)" -> PROOF FAIL
(log c5-proof.log; the failed record moved to p12/c5-AUD-TX-002-proof-FAIL.json, not committed).
Cause: scripts/revert-proof.ts runs only the labelled tests (--testNamePattern) unless one claim's it() title is
COMPUTED; then it runs the whole file (revert-proof.ts ~line 994: `titles = at.computedTitle ? null : ...`). The
Phase 23 claim passthrough-wait-holds-wallet-lock has a template-literal title (`... within ${WINDOW_TEXT}`), so the
whole file runs. The fix is a literal title at L = 52ff220, which only a rewrite of the unpushed HEAD can give; the
prompt allows no rewrite but the flip-gate redo -> operator decision.
Recommended (option 1): one-off redo of 52ff220 by the section 3 step 6 procedure (git log -1 --format=%B HEAD >
msg; git reset --soft HEAD~1; make the passthrough-wait-holds-wallet-lock it() title a plain string literal with
the same words; git commit -F msg), then re-run the proof, --validate, commit the record alone.
SAME TRAP AHEAD (no decision needed): deliberate-public-wait-holds-wallet-lock (AUD-BUY-025) and
approval-wait-holds-wallet-lock (AUD-EXIT-009) titles are also template literals; make them literal in a test(24-12)
commit BEFORE their fix commits (Tasks 11, 12), or keep their plain cases out of their test files.

## Still to do after the decision
1. AUD-TX-002 proof + validate + `docs(24-12): R2 proof record for AUD-TX-002`.
2. Mutation REDs (none run yet): the 8 txSettle cases (named in handoff-c4), the 3 AUD-TX-002 plain cases (lost race:
   "the taker treats a receipt for a prior hash as its own landing"; healthy: "the wait-bound gate dropped";
   promoted: "an exit acquisition body reads takeoverGrant() only when its call-time reason is anti-rug"),
   KP-takeover ("reconcileBuyIntents ignores the takeover tag"), the D-58 ceiling-only race mutation (both
   below-ceiling claims fail, three ceiling-stuck pass; note sendReplacement's synchronous eligible-waiter re-check
   must be mutated too), and the pre-takeover RED (`git revert --no-commit 52ff220` in a scratch worktree; each
   takeover claim fails on its label; the passthrough claim passes).
3. AUD-BUY-001 anomaly (handoff-c3), Tasks 11-12, ONE flip gate `--head --since 4634e75`, ONE end gate
   `wave-gate.sh A`, SUMMARY (all hand-offs' items + below), STATE/ROADMAP.

## SUMMARY items added by executor 6
Decisions (D-68 item 4):
- Legacy takeover claims run on a BSC scenario whose loaded chain config is set to the passthrough strategy
  (sc.ctx.chain.mevStrategy = 'passthrough'): no template routes a legacy chain through passthrough and no bot
  code changes for tests; the bot's own legacy fee, settle and takeover lines run.
- The plan's ETH_MAX_GAS_PRICE_GWEI / ETH_ANTIRUG_MAX_GAS_PRICE_GWEI in the claims are the BASE_ / BSC_ keys of the
  chains the claims run on (base 0.015 routine for the ceiling-stuck buy; BSC 1.05; unreplaceable 0.013 / 0.015).
- Two-token fixture: U on the chain's V2 DEX (base uniswap-v2, bsc pancakeswap-v2) of a V3 scenario T, so the
  routers never collide. Anti-rug is dispatched by calling the real exitTrigger.ts triggerAntiRugExit (no rug log).
- unreplaceable claim: roles swapped (stuck anti-rug sell = the scenario's V3 token; waiting exit = the V2 token);
  stuckOpHeldLock read by a routine probeWalletLock that has not started; "the base fee falls so it mines by
  itself" = the next block includes it (held by explicit include lists, never neverMine).
- claimReleased read by a second handleNewPairForChain for U (buy.skip.claimed is synchronous); reservationCounted
  read from canSnipe's 'still in flight' cooldown branch.
- healthy case reads getStuckWallets() (the health route reads the same function; its route is proven by the
  integration case and txSettle case 9), not a live GET /api/health.
- KP-takeover in process (restartGraph + reconcileBuyIntents on the temp-file DB), not the eth-only child; the intent
  row is asserted still 'signed' with the takeover-tagged hash right after the restart.
- The test's T token answers approve() eth_calls with true (a takeover approval is simulated through the strategy).
Limits relied on: none of AUD-BUY-016 (fixed), AUD-ANTIRUG-025, AUD-TX-028 (the lost-race case holds one
eth_getTransactionCount briefly and releases it at once after mining the buy).
New/converted test files for 24-15's AC-10 list (add to earlier lists): test/realpath/triage/AUD-TX-002.test.ts
(5 claims converted + 3 plain cases), test/realpath/triage/fixtures/AUD-TX-002-two-tokens.ts (new),
test/realpath/buyIntentKillPoints.test.ts (KP-takeover), test/integration/api/health.test.ts.
ISSUES: d472c5c lacks the attribution trailers; executor 5's throwaway `git add -A --no-verify` commit (handoff-c4).
