# 24-16 hand-off 1 (first executor, 2026-11-19): Tasks 1-3 done, Task 4 RED committed, Task 4 fix in progress

Why I stopped: the first executor's own context was well past half after Tasks 1-3, and Task 4's fix
still needs wide test-infrastructure work (below). I stopped at a clean boundary (no partial fix
commit; `src`, `scripts`, `dashboard` clean) instead of risking a half-made fix commit. The Task 4
work in progress is saved as `task4-wip.patch` in this folder (applies cleanly at a115c03).

## Plan base and gates

- Plan base (for the ONE flip gate at the end): `98059ff3748707d2efc347b529ac9bc706fc42d3`
  (`check-knownbug-flips.ts --head --since 98059ff3748707d2efc347b529ac9bc706fc42d3`). Not run yet.
- End gate not run yet: `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh B <outdir>`.
- Proof records go to `proofs/wave-C/` (folder exists).

## Commits so far (all unpushed)

| sha | what |
|-----|------|
| f7af77c | test: AUD-EXIT-001 RED claims (no sell quote V2/V3, taxed V2 net floor) |
| 881fb95 | behavior: AUD-EXIT-001 fix (`Fixes: AUD-EXIT-001`) |
| c579254 | docs: R2 proof AUD-EXIT-001 (PROOF VALID provedAt=881fb95) |
| b1f0cdf | test: AUD-EXIT-026 RED claim |
| a5524de | docs: AUD-EXIT-026 recorded confirmed |
| 2f2aa57 | behavior: AUD-EXIT-026 fix (`Fixes: AUD-EXIT-026`) |
| 7e5126a | docs: R2 proof AUD-EXIT-026 (PROOF VALID provedAt=2f2aa57) |
| 240cd13 | behavior: AUD-EXIT-006 fix (`Fixes: AUD-EXIT-006`) |
| d3327de | docs: R2 proof AUD-EXIT-006 (PROOF VALID provedAt=240cd13) |
| a115c03 | test: AUD-EXIT-004 RED claims `antirug-exit-approval-public-uncapped`, `approve-at-buy-missing-or-before-arming` |

Findings fixed (from `Fixes:` lines): AUD-EXIT-001, AUD-EXIT-026, AUD-EXIT-006. Proofs recorded for all three.
Census after each: 24 sites, 12 locked, 12 unlocked (all in scripts/), 0 unknown, floor 24.

## Facts for the SUMMARY (record these; they were measured)

Task 1 (AUD-EXIT-001, 881fb95):
- `sellQuoteForFloor(ctx, position, amount)` exported from src/exitEngine.ts; V2 quote net of the measured
  sell tax (ExitStateData.sellTaxBps, set by startExitMonitor's new 8th argument from the buy's safe
  honeypot verdict) or the chain maximum (`ctx.chain.honeypotChecker.maxSellTaxBps`, op
  `exit.sell-tax.assumed-max`, once per position); V3 QuoterV2 gross.
- The only private-sell 0 floor: `ANTIRUG_PRIVATE_MIN_OUT` in `privateSellMinOut` inside fullSellLocked
  (reason anti-rug, or ticket promoted = an upgraded exit). Partial sells always floor.
- New key `EXIT_NULL_QUOTE_ALERT_COUNT` (default 6, 1..1000).
- RED at the fix parent (src of 881fb95 reversed in the working tree, restored): both
  `no-sell-quote-retries-past-routine-max-failures` cases failed `expect(sellsSince()).toBe(0)` (received 1:
  the 0-floor sell went out on the first poll); `resumed-v2-position-assumes-max-sell-tax` failed on minOut
  (expected 5015442385906666n, received 0n).
- RED under mutation "the no-floor outcome goes through keepMonitoringFailedHeld": both multi-poll cases
  failed `opEntries('exit.sell.no-floor')` length 7, got 5 (the routine pause stopped polls 6 and 7).
- RED under mutation "the no-floor alert is sent on every no-floor poll": both failed the no-floor alert
  count (expected 1, got 7).
- Setups kept valid (no assertion changed): AUD-EXIT-015 probe list excludes the held-amount sell quote;
  AUD-EXIT-022's pool token reserve is 10^18 raw (a 0-wei quote is no floor under D-28). Unit/integration
  exit tests got `honeypotChecker.maxSellTaxBps` in their mock chain and a positive router quote;
  botWiring Test 22 pins the deliberate buy's `undefined` sell tax.
- `red-proof-conversions.ts`: find texts of `v2-exit-monitor-last` and `v3-fee-tier-dropped` updated
  (same mutations); `red-proof-bot-wiring.ts` after the commit: RED-OK v2-exit-monitor-last (Tests 22, 23,
  24), RED-OK v3-fee-tier-dropped (Test 24), `RED-PROOF-BOT-WIRING-OK mutants 7 control 10 passed`;
  `--check-manifest` MANIFEST-OK rows 36.
- 12 tagged golden masters re-recorded, AUD-EXIT-001 removed from every SUSPECT tag (anti-rug ones: tag only).

Task 2 (AUD-EXIT-026, 2f2aa57):
- Claim reached through an anti-rug exit's public fallback with `MEV_SELL_ANTIRUG_SLIPPAGE_PCT` 12.4 (relay
  answers 503 so the one private attempt fails inside the 60 s watchdog; 95 % liquidity pull).
- Decision (D-90, executor, D-68 item 4): the plan's "slippage 2.4 %" cannot be configured: routine exit
  slippage is src/config.ts `slippagePercent: 5` (hard-coded); the only decimal exit slippage is the
  anti-rug fallback's, so the claim uses 12.4 % there (correct quote x 8760 / 10000).
- Decision (D-91, executor, D-68 item 4): computePublicMinOut delegates to floorFromQuote for every real
  quote; a 0 quote and a floor that rounds to 0 keep today's 0 (a literal delegation would refuse the
  sell, i.e. skip a sell into a drained pool, the option D-59 rejected). A 0 % slippage keeps the quote.
  Unit pins added in test/unit/exitEngine/computePublicMinOut.test.ts.

Task 3 (AUD-EXIT-006, 240cd13; D-34 premise row agrees):
- V2 builders: private full and partial `buildV2SellTx` -> swapExactTokensForETHSupportingFeeOnTransferTokens;
  public fallback (already) the same; no plain encoding left in src/exitEngine.ts.
- V3 buy refuses a token with buy or sell tax > 0 (op `buy.skip.v3-taxed-token`, alert, skip reason
  `v3-taxed-token`).
- Plain case `public-fallback-v2-sell-fot-safe`: RED under mutation "the fallback encodes plain
  swapExactTokensForETH": `expected [ 'swapExactTokensForETH' ] to deeply equal [ ... ]`.
- Test pins moved to the supporting name in AUD-EXIT-001/-003/-004/-015, flashbots-v2; otherRoutes and
  AUD-TX-029 answer both sell signatures; AUD-TX-002's U position refuses its private sell by its 60 s
  deadline (the fallback signs 600 s) and its fallback lookup requires route public;
  v3HoneypotIntegration Tests 4-5 use an untaxed known-good token. Six V2 golden masters re-recorded.
- One full realpath run at 240cd13's tree (before AUD-TX-002's fix-up): 136 files, 730 passed, 2 failed
  (the two AUD-TX-002 cases, then fixed: AUD-TX-002 24/24); unit+integration 164 files 1503 passed.

New and converted test files so far (for the 24-20 AC-10 run): test/realpath/triage/AUD-EXIT-001.test.ts
(converted, 3 new claims, 3 plain cases), test/realpath/triage/AUD-EXIT-026.test.ts (new),
test/realpath/triage/AUD-EXIT-006.test.ts (converted, 1 plain case), test/realpath/triage/AUD-EXIT-004.test.ts
(2 new RED claims, not yet converted).

## Task 4 (AUD-EXIT-004): where it stands

RED committed (a115c03): both new claims reproduce at HEAD. With `task4-wip.patch` applied, both read
"looks fixed" (verified), so the mechanism works. The WIP contains:
- `src/utils/privateApproval.ts` (new): `approvePrivatelyLocked` (asserts `currentNonceLockScope`, never
  acquires; D-57 takeover grant -> signs on the lent nonce through the chain strategy's takeover input;
  passthrough chain -> public send capped by `publicFeeOverrides`, settled by settleUnderLock kind
  'approval', or handed back as `sent-public` when `publicSettle: 'caller'`; otherwise the chain strategy
  via sendTxWithRetry with `{ leg, token, sellEscalation: leg === 'sell' }`, attempts = MEV_SELL_FALLBACK_ATTEMPTS
  on 'sell', 1 on 'antirug-sell'); `approvePrivately` = withNonceLock(..., { lane: 'routine', op: 'approve.private' }).
- src/exitEngine.ts: exported `exitLegForReason(reason)`; `exitSettleLeg` uses it; ensureApproval calls only
  approvePrivatelyLocked (leg exitSettleLeg(settle)) and, for `sent-public`, settleExitSend directly; the
  swaps' legs use exitLegForReason; the public fallback's own approval stays PUBLIC but is now capped by
  publicFeeOverrides (draft decision D-92, see below).
- src/bot.ts: `approveAtBuy` started with `contain(...)` at the end of armPositionMonitoring (after the
  exit monitor and the anti-rug registration), never awaited; `preempted-by-antirug` -> re-reads the
  allowance, logs `approval.preempted-by-antirug`, no failure, no retry; success logs `approval.at-buy.settled`.
- Census with the WIP: 24 sites, 12 locked, 0 unknown. Lesson: passing a settle function as a callback
  value made the census report 8 unknown-lock sites; handing the sent tx back (`sent-public`) fixed it.

Draft decision D-92 (executor, D-68 item 4; record it in the SUMMARY if kept): the public fallback's
approval stays public, capped. Reason: it precedes a public sell, so it announces nothing the sell does
not; a private approval there would need the relay whose miss is often why the fallback runs, which would
block the guaranteed exit (and AUD-EXIT-011's case needs a fallback approval). It keeps D-31's intent
(no announcement of a private sell; every exit approval capped) and is the safer choice for money.

What the WIP still breaks (measured with it applied):
- unit: antiRugReason (6), exitInclusionLadder (6), failedExitBalanceTruth (1), partialSellDecoupled (1),
  mevStrategies/inclusionReconciliation (1): mocks with allowance 0 now reach approvePrivatelyLocked
  (sendTxWithRetry call counts, missing lock scope in some). Fix the mocks (a sufficient allowance where
  the test is not about approvals, or count the approval send).
- realpath: AUD-EXIT-004's Phase 23 test timed out at 15 s, and most realpath flows will stall: after every
  buy, approve-at-buy sends a private BUNDLE, and today's fixtures mine only public transactions
  (waitAntiRugArmed, landNextSell before the sell, driveChain 'miss'). Plan I had (safe, keeps every
  current test's meaning; at a fix parent there is no such bundle, so proofs' RED runs are unchanged):
  * fixtures/AUD-EXIT-001-sell-path.ts `landNextSell` and `driveExits`: also land any NON-sell bundle tx of
    the wallet one slot (12 s) after it is first seen (an approval), as a builder would.
  * fixtures/AUD-API-001-dashboard-sell.ts `driveChain`: 'miss' means the wallet's SELL bundles miss; any
    other bundle of the wallet (an approval) lands one slot after it is seen.
  * check every custom driver that mines only public txs (AUD-EXIT-001's `runChain`, AUD-TX-002's
    `driveWallet`, AUD-TX-029, AUD-EXIT-011, flashbots scenarios' `driveSlots` lands everything targeting
    the next block, so it is fine).
  * Tests that assert an exit-time approval must make the allowance short at exit (as the new
    `antirug-exit-approval-public-uncapped` does: `installSellPath(sc, { bought: 2n * bought })` after the
    approve-at-buy landed), or assert the approve-at-buy approval instead. Expect AUD-EXIT-004's Phase 23
    test (split into three tests at conversion), AUD-EXIT-011, AUD-TX-002's AUD-EXIT-009 approval claims and
    the D-57 same-token approval cases to need this.
- Still to do for Task 4 after the fixtures: split and convert the five claims to fixedBug; the three plain
  cases with their mutation REDs (`antirug-sell-behind-approve-at-buy` under "approve-at-buy's settle never
  steps aside"; `antirug-takeover-of-stuck-approve-at-buy` and
  `antirug-takeover-of-settling-approve-at-buy-below-ceiling` on a public-only harness chain (base) under
  "approvePrivatelyLocked ignores the takeover grant" and "approve-at-buy treats preempted-by-antirug as a
  failure and re-sends its approval"); re-record the 12 golden masters tagged AUD-EXIT-004 and remove the
  tag; set-triage fixed; run AUD-TX-002.test.ts (24-12's D-57 claims) and the census; proof record.

## Remaining after Task 4 (unchanged from the plan)

Task 5 (AUD-BUY-029, AUD-EXIT-024), Task 6 (AUD-EXIT-011 is `confirmed`: fix it; then the flip gate once,
`--since 98059ff...`), Task 7 (production-sell-replay fork test, test-only plus any `refactor(24-16)`
export), Task 8 (operator checkpoint: write the hand-off here first, the one-line command with the
baseline manifest path from 24-BASELINE.json filled in both places), Task 9 after "postfix done".
End gate `wave-gate.sh B` after the last code commit, then SUMMARY, then STATE/ROADMAP.
Operator items to carry: BSC/Base/Arbitrum gas defaults; TELEGRAM_ALLOW_MODE in the real .env.
Next decision number after this hand-off's drafts: D-93 (D-90 and D-91 are taken; D-92 is the draft above).
