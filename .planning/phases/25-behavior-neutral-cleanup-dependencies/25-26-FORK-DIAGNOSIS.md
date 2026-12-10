Summary 1: Both run-3 failures are stale tests, not src/ bugs. Phase 24 changed these two behaviors on purpose, and the fork files were never updated to match.
Summary 2: captureRehearsal expects exit_state to be deleted the moment the sell lands. Since cf83cbb6 (24-05, AUD-EXIT-020, OD-42, D-36), exit_state is kept until the sell is final at ETH_CONFIRM_DEPTH. exitStatePersistence Test 1 seeds a row with no stored probe, which src treats as a pre-schema-13 row and re-baselines on resume. That has been so since a7623c1b (24-17, AUD-EXIT-015, OD-36, D-30).
Summary 3: Phase 25 is not involved. The money path behaves as designed: the SELL half ran on the fork end to end, and Test 2 in the same run proved that a real row's high_water_mark survives a restart. Both fixes are test-only and catch the tests up with the decisions above. No test needs weakening.

# 25-26 fork run 3: diagnosis of the 2 remaining failures

Read-only diagnosis, 2026-12-10, HEAD d73ca5c0, branch phase-25-behavior-neutral-cleanup-dependencies.
Sources: the redacted run-3 log C:/Users/jackc/crypto-snipe-bot-backups/fork-run-25-26-full-3.log (428 lines; cited as "log:N"), the first diagnosis (scratchpad fork-diagnosis-25-26.md), src/ and test/ at HEAD, git history, and the Phase 24 CONTEXT, SUMMARY and findings records. The fork suite was not run and no network was touched. Inferences are marked **(inference)**.

---

## Failure 1: test/fork/captureRehearsal.fork.test.ts:501, "balance-truth GENUINE-CLOSE … exit_state DELETED"

### What the run shows
- The buy landed. Settled at nonce 458, block 17216124 (log:129-131). The LP baseline and anti-rug registration followed (log:132-136).
- The stop-loss sell landed through the engine's own poll loop: `TX sent (passthrough)` 04:42:24.345, `Settled sell at nonce 460: mined`, block 17216138, 04:42:24.401 (log:138-140), then `Decoded WETH Withdrawal (V2)` amountOut 12435340397388186 (log:141).
- `antirug.unregister` for trade 1 at 04:42:24.466 (log:142). A Telegram alert at 04:42:24.470 (log:143) matches the "`stop-loss confirmed`" alert the success path sends (src/exitEngine.ts:4297-4298) **(inference: the notifier refusal line does not carry the text)**. The test failed right after (log:144). The case ran 6837 ms in total.
- Every assertion before line 496 passed: the sell row with a non-null amount_out, tx hash and block; the ops `exit.poll.cycle`, `exit.trigger.stop-loss`, `exit.full.executed` (reason stop-loss), `exit.receipt.decoded` (equal to the DB value) and `exit.worker.enqueued`. **So the SELL half of the lifecycle works on a fork at HEAD**: buy, then monitor, then stop-loss trigger, then ExitWorker, then passthrough sell, then receipt decode, then the sell row.
- The test then read the residual balance (0) and found exit_state row `{ trade_id: 1, exit_status: null }`.

### Root cause (src at HEAD)
1. On the success path, executeFullSell reads the balance again after the sell. At or below dust, with a sell hash, the position does **not** go through teardownGenuineClose. It calls `beginPendingClose` and sets `closePending = true` (src/exitEngine.ts:4238-4293; comment at 4244-4247: "the close of a sell of ours waits for the confirmation depth before its exit_state is deleted (onSellFinality)").
2. `beginPendingClose` (src/exitEngine.ts:2448-2457) does everything teardownGenuineClose does **except delete exit_state**:
   - it marks the monitor closed and sets the buy row to `sold`;
   - it clears the timers and calls `unsubscribeAntiRug`;
   - it lifts the routine pause and forgets the decimals, the alert streak and the in-memory state.

   This is exactly the state the test saw: anti-rug unregistered (log:142), exit_state kept, exit_status untouched (null).
3. Only `finishClose` deletes exit_state (src/exitEngine.ts:3507-3513, op `exit.full.final-teardown`), and only `onSellFinality` calls it (src/exitEngine.ts:3514-3536). That happens once the sell is reported `final` at the confirmation depth and a balance read at depth is still at or below dust. Above dust, the position is restored as held (3530-3535).
4. Who starts the re-check for this private (passthrough) leg:
   - txManager attaches `handle.finality = { depth: ctx.chain.confirmDepth ?? 3, blockTimeMs: ctx.chain.blockTimeMs ?? 12_000, … }` (src/utils/txManager.ts:127-131).
   - escalatePrivateSell passes `onSellFinality` on the handle (src/exitEngine.ts:3869-3874; txManager.ts:245-253).
   - Once passthrough reports `nativeConfirmed`, reconciliation calls `watchInclusion` (src/utils/mevStrategies/reconciliation.ts:1641-1642), which calls `startInclusionRecheck` (reconciliation.ts:1236-1249).
   - So `watched = priv.landed && priv.txHash === txHash` is true (exitEngine.ts:4253). **(inference: the `exit.full.close-pending` op carrying `watched` went to the test's recording logger, which is not printed. The kept row confirms that finishClose did not run immediately.)**
5. `startInclusionRecheck` (reconciliation.ts:446-542) polls the head once per `blockTimeMs` until `head >= inclusionBlock + depth - 1` (466-480, `await sleep(blockTimeMs)`). For eth, blockTimeMs is 12 000 ms (src/chainRegistry.ts:275, copied at :974; the test's chain spreads `...eth`). The depth is 3 (test/.env.test:187 `ETH_CONFIRM_DEPTH=3`). The earliest the exit_state delete can happen is therefore about 12 s after the sell.
6. The test reads exit_state right after `waitForSellRow` returns (test:432-501). In this run that was about 70 ms after the sell was mined, and in any run it is at most one 2.5 s poll. The test also stops interval mining first (test:437, `evm_setIntervalMining [0]`), so the depth blocks are never mined. **The assertion cannot pass at HEAD in any run.**

### Stale test or real bug: **stale test**
- The deferred delete is a deliberate Phase 24 change: **cf83cbb6** "behavior(24-05): a sell's close deletes exit_state only once the sell is final at the confirmation depth", 2026-11-15 16:19 -0500. It fixes **AUD-EXIT-020** (.planning/audit/findings/AUD-EXIT-020.json), card **OD-42**, ruling **D-36** (24-CONTEXT.md:118: "the balance is re-checked after a few blocks before teardown"), with OD-54 / D-04's per-chain confirmation depth.
- The purpose is reorg safety. If the sell is reorged out, the position must be restored from exit_state, so the row cannot be gone yet.
- Later refinements: **b2ae8ab2** (24-27 Task 3, AUD-EXIT-043 / IN-10, 2026-11-21) moved the in-memory part into `beginPendingClose` and added the boot cleanup. 98d12abc (24-27) did the same for partial sells. 84fd641d (24-31) applied the same close to a sale recorded from chain truth.
- cf83cbb6 updated the realpath and unit pins: AUD-EXIT-020 ("torn down at depth 1" became "close pending at depth 1"), AUD-TX-012, AUD-EXIT-011/015/017, and antiRugReason Test 4. The design is pinned by test/realpath/triage/AUD-EXIT-020.test.ts:91-96 (`exit.full.close-pending`). cf83cbb6 touched **no fork file**.
- The last green run of this case was the phase22Files run (ledger vpu-20261115T064959, 06:49 UTC = 01:49 -0500 on 2026-11-15; 24-FORK-RESULTS.json phase22Files: captureRehearsal 2/2). That is about 14.5 h **before** cf83cbb6.
- From 2026-11-17 the breakage was hidden: the buy never landed because of the 24-12 gas-ceiling drift (first diagnosis, item C). Run 3 is the first fork run since cf83cbb6 in which the sell completed.

### Is a fully-sold position with an exit_state row a real problem? No, by design
- **Resume does not monitor or sell it again.** Both reboot scans select `t.status = 'pending' AND t.action = 'buy'` only (src/utils/db.ts:978-984 getResumeExitMonitorTrades; :992-999 getResumeAntiRugTrades). `beginPendingClose` already set the buy row to `sold` (exitEngine.ts:2450).
- **The dashboard does not show it as open.** Open positions are `buy_status === 'pending'` (src/api/helpers/positions.ts:78). exit_state is read only for those.
- **A restart inside the depth window is cleaned up at boot.** `reconcileExitAttempts` first calls `deleteClosedTradeExitStates` (exitEngine.ts:5219-5227). That deletes the exit_state of every non-pending buy with a landed exit attempt and no unresolved one (db.ts:1364-1388; b2ae8ab2).
- **At depth:** the balance is still at or below dust, so the row is deleted (finishClose). Above dust, the position is restored as held. Reorged out, it is restored as held, or the row is removed if the wallet no longer holds the position (3537-3604).
- One minor residue **(inference, not a failure cause)**: if the re-check gives up (depth not reached within depth × blockTime × 3 = 108 s on ETH, reconciliation.ts:473-477, which alerts), the row stays until the next boot cleanup. Nothing selects it in the meantime (the trade is `sold`), so this is cosmetic, not money.

### Phase 25 involvement: **no**
None of the code on this path changed in Phase 25. That is beginPendingClose, finishClose, onSellFinality, the success path, txManager's handle.finality, watchInclusion, startInclusionRecheck and the passthrough settle; see the shared evidence below. The one Phase 25 change on the path is 081e7eb2 (25-17): `unsubscribeAntiRug` is now imported from `./anti-rug/registry`. It worked: `antirug.unregister` fired (log:142), and the test's own anti-rug assertion comes after line 501, so this run did not test it. 5a4ce074 (25-14) left `clearAllTimersForToken(chain, token)` semantically unchanged; the legacy timer registry it removed was always empty.

### Proposed fix: test-only (catches up with AUD-EXIT-020 / D-36, cf83cbb6 + b2ae8ab2)
In the `residualBalance === 0n` branch, assert the two-stage close as src now does it. Keep every existing assertion's intent.
1. **Immediately after the sell row appears** (pending close, D-36):
   - the buy row `status = 'sold'`;
   - anti-rug unregistered (the existing assertion);
   - exit_state **present** with `exit_status` null;
   - one `exit.full.close-pending` op in `opLog` with `fields.watched === true`. That proves the depth re-check is armed and the delete was not skipped.
2. **Keep interval mining running.** Move `evm_setIntervalMining [0]` (test:437) to after step 3. Then wait, bounded, for the depth: poll `opLog` for `exit.full.final-teardown` and the DB for the row's absence. The bound should be at least 3 re-check periods (for example 45-60 s) and well under the 108 s give-up. Expected: about 12-13 s (one 12 s re-check sleep, with 500 ms blocks).
3. Then assert the genuine-close end state:
   - the exit_state row is **deleted** (the existing message, now at depth);
   - the balance is still 0;
   - no `exit.full.held-at-depth` op.
4. Update the test's comment block (lines 476-489) to cite AUD-EXIT-020 / D-36.

Do not shorten `blockTimeMs` in the test's chain: the re-check timing is the production value. Note also that this fix runs the D-36 finality teardown on a real fork for the first time. **If step 2 times out, that would be a real finding** (onSellFinality on the passthrough private leg), not something to relax.

### Confidence
High. The code path is explicit, and every observable in the log matches beginPendingClose. The timing makes the old assertion impossible to satisfy at HEAD.

### Not determined
- The recording logger's `opLog` is not in the log, so the `exit.full.close-pending` op and its `watched` value are inferred from the kept row plus the code.
- Whether the depth re-check's final teardown completes on a fork. It has never run there; the fix above would exercise it.

---

## Failure 2: test/fork/exitStatePersistence.fork.test.ts:406, Test 1 "reloads identical high_water_mark …": `expected null to be 2100000`

### What the run shows
- Test 1 ran 27 ms: `Partial sell targets configured` (2x:50), `Chain registry built`, then exactly **one** Telegram alert refusal at 04:42:25.576 (log:169), then the failure (log:170).
- All pre-restart assertions passed (test:369-378): `trailing_activated` 1, targets `["2"]`, legacy list `[]`, tiers_legacy 0, HWM > entry. So the seeded row was written as intended. After resume the row exists, but `high_water_mark` is NULL.
- **Test 2 passed** in the same run (log:186). It does the same restart and reload on a row written by the **real** startExitMonitor and real poll loop, after a ≥2x pump, and asserts `post.high_water_mark === pre.high_water_mark`, the trailing flag, the targets, the volatility samples and the entry price. Test 3 (exit_failed_held resume) also passed.

### Root cause (src at HEAD)
1. Test 1's synthetic `preState` (test:351-360) has no `probeAmountRaw`, `tokenDecimals` or `sellTaxBps`. `serializeExitState` therefore writes `probe_amount_raw = NULL` (src/exitEngine.ts:423).
2. `resumeExitMonitor` loads the row (exitEngine.ts:6532, 6546-6547). `deserializeExitState` leaves `probeAmountRaw` undefined when the column is NULL (exitEngine.ts:479). Then: "`if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);`" (exitEngine.ts:6551).
3. `rebaselineLegacyState` (exitEngine.ts:2137-2151):
   - sets entry price and HWM to null, `trailingActivated` to false and the volatility tracker to empty;
   - stores a fresh probe and runs `rebaselineExitState` (src/utils/db.ts:448-453: `SET entry_price = NULL, high_water_mark = NULL, trailing_activated = 0, volatility_samples = '[]', probe_amount_raw = @probeAmountRaw, token_decimals = NULL`);
   - sends one alert, "stop-loss history reset after the Phase 24 price fix". That alert is the single refusal at log:169 **(inference: the only other alert on this resume path, legacyTiersSuspended, needs tiers_legacy = 1, and the test asserted 0)**.
4. So line 406 sees NULL. With that line fixed, the test would fail next at 407 (trailing 0 vs 1), 412 (volatility samples) and 414 (entry price NULL).

### Stale test or real bug: **stale test** (the fixture is a legacy-shaped row)
- **Deliberate change:** **a7623c1b** "behavior(24-17): resume and re-arm use the stored probe, decimals and sell tax; a pre-schema-13 row is re-armed unbaselined with one alert", 2026-11-19 21:55 -0500, plan 24-17 Task 3. It fixes **AUD-EXIT-015** (S1; .planning/audit/findings/AUD-EXIT-015.json), card **OD-36**, ruling **D-30** (24-CONTEXT.md:112; kept as written by the fork re-ruling **D-60**, 24-CONTEXT.md:184).
- **Rationale:** a row with no stored probe was written before schema 13. Its entry and HWM were measured with an unknown probe in another unit, so carrying them forward would mis-fire stop-loss and trailing. The ruled behavior is to re-arm unbaselined, with one alert. Pinned by test/realpath/triage/AUD-EXIT-015.test.ts:166-198 (`legacy-row-rebaselined`, `correct: { entryClearedAtResume: true, resetAlerts: 1 }`).
- **History:** Test 1 dates from 74922a1f (2026-05-26), before probes existed. It last passed on 2026-11-15 (24-FORK-RESULTS.json phase22Files: exitStatePersistence 3/3), before both 24-17 changes. a7623c1b updated the unit and realpath mocks (stored probe 1e16 and 16 decimals) but touched no fork file. The partial-tier part of this test's drift (d56adbba, 24-17 Task 9) was caught up in b36378f1. This is the second 24-17 change to the same row shape.

### Is high_water_mark lost across a real restart? No (question 3)
- **Writes.** Every src writer of exit_state produces a row with a probe:
  - startExitMonitor computes `probeAmountRaw = probeAmountFor(originalTokenAmount)` and puts it in the state it persists (exitEngine.ts:6442, 6474, 6482);
  - resume's no-row branch does the same (6570, 6595, 6599);
  - the intent-to-trade rebind seeds from the live in-memory state that startExitMonitor built (src/bot.ts:5431);
  - every later write serializes a deserialized state (2503, 2753, 4858-4865, 5718-5720), and the upsert never clears a stored probe (db.ts:384, `probe_amount_raw = COALESCE(exit_state.probe_amount_raw, @probeAmountRaw)`);
  - the HWM is written on every persist (db.ts:387, `high_water_mark = @highWaterMark`; poll persist at exitEngine.ts:6385).
- **Reads on restart.** `deserializeExitState` restores `highWaterMark: row.high_water_mark` and the probe (exitEngine.ts:467, 479). The rebaseline branch is skipped when the probe is present (6551).
- **Trailing math after a restart.** `state.highWaterMark` comes from the row and is updated on each poll (6256-6259). The trigger is `const triggerPrice = highWaterMark * (1 - effectivePct / 100);` (6290), armed by the restored `trailingActivated` (6321).
- **Real-path proof in this run:** Test 2 passed, on a row the real buy, monitor and poll loop wrote.
- **When a NULL HWM is by design:**
  - only for a pre-schema-13 row on its first resume (or a pre-schema-13 state in the poll, 6203);
  - and for a monitor armed unbaselined because the first quote failed (D-29), until the first good quote sets entry and HWM (6243-6251).

  For a legacy row, the trailing history is reset deliberately: trailing re-activates at 2x the new baseline, and there is one alert. That is the ruled D-30 trade-off, not a loss on normal restarts.

### Phase 25 involvement: **no**
serializeExitState, deserializeExitState, resumeExitMonitor, rebaselineLegacyState, pollExitStrategy, upsertExitState and rebaselineExitState are unchanged in Phase 25 (shared evidence below). 25-15 (2b1d3e92, env loaded first) did not affect the test's env: `exitConfig.partialSellTiers[0].multiple === 2` passed (test:374).

### Proposed fix: test-only (catches up with AUD-EXIT-015 / D-30, a7623c1b)
1. Seed `preState` with the fields every HEAD write path stores, as startExitMonitor builds them (exitEngine.ts:6463-6476):
   - `probeAmountRaw: exitEngine.probeAmountFor(originalTokenAmount)` (exported, exitEngine.ts:531);
   - `tokenDecimals: 18`;
   - optionally `sellTaxBps`.
2. Assert that `pre.probe_amount_raw` is non-null.
3. Add pre/post equality for `probe_amount_raw` and `token_decimals`, and `reloaded.probeAmountRaw === preState.probeAmountRaw`.
4. Leave every existing pre/post equality (HWM, trailing, tiers, targets, samples, entry, original amount) unchanged.
5. Update the header comment (lines 5-14, 342-345) to cite a7623c1b / D-30.

Optional, stronger and not weaker: a separate assertion or case that a row seeded **without** a probe is rebaselined (entry and HWM NULL, trailing 0, probe stored). AUD-EXIT-015's realpath claim already pins this.

### Confidence
High. The cause is deterministic and the code lines are explicit; Test 2 confirms the real path.

### Not determined
The `exit.monitor.legacy-rebaselined` op is not visible because the file's ctx logger is a no-op. That the alert at log:169 is the rebaseline alert is an inference from the code path (see root cause 3).

---

## Shared evidence: Phase 25 did not touch either path (question 5)
- Merge base with main: c479c493 (post-Phase-24 intel refresh). Non-Prettier Phase 25 commits touching src/: cc232149 (25-10), b788a777, e689c7f5, cf065a54, 8647b965 and 5a4ce074 (25-14), 2b1d3e92 (25-15), 081e7eb2 (25-17), ebee452c (25-18), 46011787 (25-19), 15dfae8a (25-20), 77215f6b (25-23).
- **20a90da8 (Prettier) is format-only for every file on both paths.** Running the repo's Prettier (.prettierrc.json) over the c479c493 versions of src/exitEngine.ts, src/utils/db.ts, src/utils/txManager.ts, src/utils/mevStrategies/reconciliation.ts, src/utils/mevStrategies/passthrough.ts and src/utils/txSettle.ts gives output **byte-identical** to 20a90da8. No commit touched these files between c479c493 and 20a90da8.
- **After 20a90da8,** the only changes to src/exitEngine.ts, db.ts, txManager.ts, mevStrategies/, txSettle.ts, exitManager.ts and anti-rug/ are:
  - exitEngine.ts: 8 lines of import swap (081e7eb2). `unsubscribeAntiRug` comes from the registry, and restoreHeldAfterReorg uses `armAntiRugPosition`.
  - exitManager.ts: 5a4ce074 removed the single-argument overloads and the always-empty legacy timer registry. The two-argument behavior of `clearAllTimersForToken`, `tryAcquireSellLock` and `releaseSellLock` is unchanged.
  - The anti-rug registry move (081e7eb2) and the raceTelemetry deletion (e689c7f5).
- chainRegistry.ts (confirmDepth and blockTimeMs) is unchanged after Prettier. dbSchema.ts, envNumber.ts and config.ts got only export-visibility (knip) and env-load changes.
- Neither failure is attributable to Node 26, Hardhat, ethers, vitest or the deps bumps: both are deterministic consequences of the Phase 24 src design above.

## Side observation (not a cause of either failure; flagged rather than dismissed)
In captureRehearsal and exitStatePersistence Test 2, the anti-rug HTTP fallback logged `startBlock: 0` (log:136 and the Test 2 equivalent).

Why it happens:
- `startChainAntiRugListener` first stamps the dry-run start with `INSERT INTO chain_state (chain, last_seen_block, …) VALUES (?, 0, ?, ?)` when the chain has no row (src/anti-rug/detector.ts:1093; src/utils/db.ts:1090-1095).
- The HTTP poller then seeds `lastBlock` from that row (detector.ts:2163-2167). Its "seed with current block" branch (2172-2174) is therefore unreachable on a chain's first start.
- With a position already registered, the first tick scans `chunkRanges(lastBlock + 1, currentBlock, cap)` (detector.ts:2221) from block 1.

Impact:
- In the fork tests, this sends getLogs for historic blocks through the fork node for a few seconds.
- **In production, it probably needs a chain's first-ever listener start, with no WebSocket URL and a position registered before the first empty poll tick** (an empty tick re-seeds to the head, detector.ts:2213-2216) **(inference, not verified)**. WebSocket URLs are optional (.env.example:15-36; Base and Arbitrum default to HTTP polling).

This predates Phase 24/25 (the stamp is from 3659a323, Phase 20). It is outside this plan's scope. Have it checked separately: if the trigger is reachable in production, anti-rug HTTP coverage of a new position would start from genesis instead of the head.

## Process gap (for the 25-26 SUMMARY, extends the first diagnosis)
The two Phase 24 commits that changed these behaviors updated the unit and realpath pins but not the fork files that assert the old behavior:
- cf83cbb6 (24-05, exit_state deleted at depth);
- a7623c1b (24-17, legacy rebaseline).

No fork run of the handler-driven files happened after either commit. From 2026-11-17 the gas-ceiling drift kept the buys from landing, which hid the sell-half drift until this run.

## Overall verdict
Both remaining failures are stale tests that predate deliberate, ruled Phase 24 behavior. Neither is a src/ bug, and neither involves Phase 25.

**captureRehearsal.** exit_state for a fully sold position is now kept until the sell is final at the confirmation depth, for reorg safety (AUD-EXIT-020, OD-42, D-36; cf83cbb6, refined in b2ae8ab2). The close is immediate everywhere that matters for money:
- the buy row is `sold`;
- the timers are cleared;
- anti-rug is unregistered;
- resume and the dashboard ignore the position;
- a restart before depth deletes the row at boot.

The test checks for the delete about 70 ms after the sell, and stops mining blocks before the depth.

**exitStatePersistence Test 1.** It seeds a row with no stored probe, which src treats as a pre-schema-13 row and re-baselines on resume (AUD-EXIT-015, OD-36, D-30; a7623c1b). Every row src writes at HEAD carries a probe, and Test 2 in the same run proved on the real write path that high_water_mark and the trailing flag survive a restart. So the trailing stop after a restart uses the correct HWM.

**The SELL half of the lifecycle ran on a fork at HEAD.** Buy, stop-loss trigger, ExitWorker, passthrough sell, receipt-decoded sell row and pending close all ran, which retires the first diagnosis's main caveat.

Both fixes are test-only and need no operator ruling on src/, and no assertion is weakened. The captureRehearsal fix asserts the two-stage close and waits for the final teardown at depth. Because that runs D-36's finality teardown on a fork for the first time, a timeout there would be a real finding to stop on, not a test to loosen.
