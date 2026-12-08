# 24-12 running hand-off (executor 3 = continuation 2). READ handoff.md, then handoff-c1.md, then this.

Plan base 4634e75fd08a6731db882b47b4f14f4e28b91e73. Executor 3 started 2026-11-18 ~02:15 UTC (local Nov 17 21:15).

## Done by executor 3
- bd4f39e docs: registered AUD-TESTI-035 (orchestrator item (a)): dotenvSrcSkip case (f) failed once
  (run-20261118T013503-13096-928e1f, text lost); 60 reruns pass (30 alone p12/dotenvf/run-01..30.log,
  30 five-at-a-time load-1-1..6-5.log); ledger kinds same as passing runs, 110/110 net-allow loopback.
  Candidate, S3, capital none, owner Phase 29. No rail file touched.
- 8fc1620 docs: TESTI.json re-audit rows for test/.env.test (52241b8, 5eb04cf, 9ba6384). check.ts
  --stage partial FAILED without them (audited_sha must equal the file's last-change sha). EVERY later
  commit that changes test/.env.test needs another row (use p12/reaudit.cjs <rows.json>; Task 10's
  PUBLIC_TX_WAIT_MS line will). check.ts partial/triage/phase24 --through-wave A all PASS at 8fc1620.
- Orchestrator item (b): AUD-TX-017 (confirmed S3, not in population, recommendation Phase 29) already
  covers "the reconcile helper's alerts are wired to a no-op". Tasks 10-12 do not cover those alerts ->
  left to its owner (say so in SUMMARY). New settle-helper alerts must use a REAL channel
  (broadcast.finality.alert / sendCtxAlert), never the no-op.

## Next
- Task 10 from the start (AUD-EXIT-010 RED first).
- bbd3498 test: AUD-EXIT-010 RED (2 knownBug claims, both reproduce, ~6 s each, own 120 s limits).
  a4c4cbd docs: AUD-EXIT-010 confirmed (phase 24). KEY FACT: ethers 6.16 contract-method sends return a
  ContractTransactionResponse with startBlock -1 (contract.js:232, provider.js:963): stx.wait() NEVER detects a
  replacement and polls the replaced hash forever. So settleUnderLock must find replacements itself (nonce read +
  block scan for wallet's tx at that nonce, compare to/data/value), never via ethers wait() errors.
  Claim-1 observed differs from plan text (plan: generic catch; real: never ends) -> SUMMARY decision (D-68 item 4).
- ebb802e refactor: src/utils/txSettle.ts settleUnderLock (no caller), nonceAuthority markWalletStuck/clearWalletStuck/
  getStuckWallets (lock-timeout alert names the stuck nonce), PUBLIC_TX_WAIT_MS spec row + .env.example + test/.env.test.
  test/realpath/txSettle.test.ts 9 cases pass (4.8 s). Gates: realpath 128 files 663/663, unit+integration 161 files
  1451/1451, tsc x3, mock gate 0, taxonomy PASS. env matrix UNCHANGED (133/133, no re-record: PUBLIC_TX_WAIT_MS is not
  read by config/registry/risk). Census FAILS at ebb802e by design (txSettle.ts sendReplacement unlocked: no caller);
  counts after the passthrough commit. Logs: p12/txsettle-1.log, ui-t10r.log, rp-t10r.log.
  Then a docs commit: TESTI.json re-audit row for test/.env.test (audited_sha = ebb802e full sha).
- NEXT: the two adjacent AUD-TX-002 commits (passthrough settle; then D-57/D-58 takeover). Nothing of them committed yet.

## STOPPED HERE (executor 3), clean committed boundary: HEAD 58264ff. Tree clean except the never-staged files.
Reason: the two AUD-TX-002 commits must be adjacent and must not be split across agents; the passthrough commit still
needs ~27 unit + 11 realpath fixes, and the takeover commit after it is larger than this whole session's work. Not
enough context left to do both safely.

### Commits by executor 3 (in order after 2c733da)
bd4f39e docs AUD-TESTI-035 registered | 8fc1620 docs TESTI re-audit rows (52241b8, 5eb04cf, 9ba6384) |
bbd3498 test AUD-EXIT-010 RED | a4c4cbd docs AUD-EXIT-010 confirmed | ebb802e refactor settle helper | 58264ff docs TESTI row (ebb802e)

### Ready-but-uncommitted passthrough commit (AUD-TX-002 commit 1): p12/wip-passthrough.patch
(sha256 4420be01be0c6ec5c7001e830fc7d1bca543d3d6a3508e443eac5f730e89933b; `git apply` it on 58264ff, checked to apply;
full file copies in p12/wip-files/). Contents:
- txSettle.ts: SIGNATURE CHANGED to settleUnderLock(sent, signer, ctx, leg, opts) (ctx has no wallet). REASON (record as a
  D-68 decision): with the signer inside the ctx object literal the census read the site `unknown` ("argument 1 has no
  traceable form"); the plan's own fallback (an explicit Signer-typed parameter) -> census 24 sites, locked 12, unknown 0,
  0 problems. So census-locked-after-passthrough should be 12 (re-check with --print after committing).
  Default alert: sendCtxAlert when ctx.chain.displayName, else sendChainAlert('[NAME]').
- passthrough.ts: tx.wait(3) block replaced by settleUnderLock(tx, wallet, {chain:{...this.chain, blockTimeMs:
  broadcast?.finality?.blockTimeMs}, httpProvider: provider, log}, leg, {onSigned adapter, alert: broadcast?.finality?.alert,
  what}); mined -> nativeConfirmed (hash = the hash that mined; repriced logs passthrough.wait.repriced-landed with
  replacementHash/txHash as AUD-TX-011 pins); reverted -> revertedHash; nonce-consumed -> unconfirmed (reconcile decides).
  classifyWaitError import removed. NOTE: the plan's "private-path wait in reconciliation.ts:557" no longer exists (only
  passthrough.ts had a .wait); say so in the SUMMARY.
- health.ts: stuckWallets: getStuckWallets(); test/integration/api/health.test.ts +1 case (8/8 pass).
- txSettle.test.ts: case (9) also checks GET /health stuckWallets while stuck and [] after (9/9 pass).
- AUD-TX-002.test.ts: passthrough-wait-holds-wallet-lock converted to fixedBug (correct byte-identical, closes-finding
  marker); buggy-shape pins replaced (old -> new, list them in the commit body): result null/150 blocks -> settledAfterMs
  <= 120 s; statusOf accepted -> replaced; minedCount nonce -> nonce+1; receiptPolls >100 -> one tx.replaced.stuck with the
  replacement hash, same nonce/data, both fees >= 9/8; 'TX confirmed' false -> false (still: the replacement reverts);
  trades 0 -> 0 after buy.intent.reverted + mev.reconcile.mined-but-reverted; submitted 1 -> 2; probe pending -> 'probe-ran'.
  Its 6 tests pass.
  OPERATOR NOTE (SUMMARY + User Setup): a public (Base/Arbitrum) snipe still unmined at the 60 s bound is resent with the
  SAME calldata, whose 60 s swap deadline (bot.ts SNIPE_DEADLINE_SEC) has passed, so the replacement REVERTS: it settles the
  nonce like a cancel at one reverted swap's gas, and the buy never lands late (money-safe; intent resolves reverted).
### What still fails with the patch applied (must be fixed IN the passthrough commit)
- unit (5 files, 27 tests; logs p12/ui-t10p.log): test/unit/bot/deliberateBuyArmMonitoring.test.ts (5),
  test/unit/bot/noDoubleBuyReconcile.test.ts (13), test/unit/exitEngine/attemptBudget.test.ts (4),
  test/unit/exitEngine/noDoubleSellReconcile.test.ts (4), test/unit/mevStrategies/inclusionReconciliation.test.ts (1).
  Cause: they drive the REAL passthrough strategy with stub wallets/providers whose tx.wait() rejects/times out; now a
  stub tx that never mines keeps the lock (settle waits, 5 s test timeouts). Rework each stub so the settle ends the way
  the case means (e.g. stub getTransactionCount past the nonce + empty getBlock -> nonce-consumed after 3 scans -> the
  helper's reconcile decides; or a status-1/0 receipt), and convert inclusionReconciliation's
  'passthrough.wait.timeout' pin to the settle's counterpart. Keep each case's intent; list old -> new.
- realpath (5 files, 11 tests; log p12/rp-t10p.log): harness.test.ts 4 ('tx.wait(3) needs three blocks' pins on base/arb
  public buys; now reported at the first receipt + AUD-TX-012 depth re-check), scenarios/otherRoutes.test.ts 3
  (public-v2-buy, public-v3-buy, public-full-sell golden masters: re-record in the behavior commit, check recdiff), and
  arming waits that time out: ordering/boot.test.ts 1 (deliberate buy), triage/AUD-EXIT-017.test.ts 2,
  triage/AUD-BUY-001.test.ts 1 (status 0 signal null): DIAGNOSE (first failure per file; possibly the base buy now
  returns before blocks the test mines, or the deliberate-buy path; do not assume).
### Then
- commit the passthrough behavior commit (Fixes: AUD-TX-002; cite OD-54, OD-17, D-04, D-05; list pin mappings; env and
  census results); census --print -> append `census-locked-after-passthrough=<n>` to 24-12-SUMMARY.md (create it with just
  that line; later EDIT around it). Do NOT commit the SUMMARY line between the two AUD-TX-002 commits if that would put a
  docs commit between them: AC-14 needs the two fix commits adjacent, so append the line to the working-tree SUMMARY right
  after the passthrough commit but commit it only after the takeover commit (the verify reads the file, not a commit).
- IMMEDIATELY the D-57/D-58 takeover commit: design in p12/takeover-design.md.
- Then Tasks 11, 12, proofs (AUD-TX-002 after its 2nd commit; AUD-EXIT-010 with Task 12), ONE flip gate
  --head --since 4634e75, ONE wave-gate.sh A, SUMMARY, STATE/ROADMAP.

### SUMMARY items added by executor 3 (carry with handoff.md and handoff-c1.md items)
- Orchestrator item (a): AUD-TESTI-035 (candidate, S3, Phase 29), 60/60 reruns pass; not a rail-file change.
- Orchestrator item (b): AUD-TX-017 (confirmed S3) already covers the reconcile helper's no-op alerts; not in Tasks
  10-12's text -> left to its owner (Phase 29 per its recommendation). The settle helper alerts on the real channel.
- TESTI ledger: earlier 24-12 commits changed test/.env.test without re-audit rows; check.ts --stage partial failed;
  fixed by 8fc1620 (and 58264ff for ebb802e). Every later test/.env.test change needs a row (p12/reaudit.cjs).
- D-68 decisions: AUD-EXIT-010 claim-1 observed is "never ends" (ethers ContractTransactionResponse is not replaceable),
  not the plan's "generic catch"; PUBLIC_TX_WAIT_MS landed in the refactor commit (env matrix unchanged, so section 6's
  refactor exception holds; the hand-off's predicted re-record was not needed); explicit signer parameter (census).
- New/converted test files so far (for 24-15's AC-10): test/realpath/triage/AUD-EXIT-010.test.ts (new),
  test/realpath/txSettle.test.ts (new); with the patch: AUD-TX-002.test.ts (converted), test/integration/api/health.test.ts (+1).
- Timing: AUD-EXIT-010 cases ~6 s alone (own 120 s limits); txSettle cases 0.08-1.1 s alone (60 s limits, comment in file).
