# Fork-suite diagnosis (read-only investigator, 2026-12-10) — operator chose "Fix now, then re-run"

Run 2 log: C:/Users/jackc/crypto-snipe-bot-backups/fork-run-25-26-full.log (redacted, no URL). Run 2: 15 failed / 50 passed / 1 skipped (66, 19 files). Run 1: 16 failed (adds E).
Verdict: no Phase 25 regression, no money-path bug; src/ behaves as designed everywhere. A–C are Phase 24 drift (fork files not re-run on a fork after 2026-11-15; 24-FORK-RESULTS.json phase22Files shows them passing for real then). D–E are latent order dependence exposed by 25-06's single-invocation test:fork (one shared Hardhat node; fork block and account #0 balance leak between files). No evidence of Node 26 / Hardhat 2.26 / ethers 6.17 / ws override / vitest 4.1.2 involvement. All fixes test-only; none may weaken a test.

## A. test/fork/antiRugDetector.fork.test.ts — 7 tests
- Cause: src/anti-rug/circuitBreaker.ts:357 calls recordBreakerReset(chain, resetAt) unguarded; the fork test's db mock (antiRugDetector.fork.test.ts:104-117) lacks it; afterEach (:438-452, call :450) runs resetCircuitBreaker after every test → all 7 fail in the hook. selectTrippedBreakers is also missing (swallowed by hydrate()'s try/catch :118-123).
- Introduced: 67a5b066 (24-19, 2026-11-20) — its message says unit+integration db mocks gained the five breaker functions; the fork mock was missed.
- Fix: add to the mock exactly as test/integration/anti-rug/multiSignalEnd2End.test.ts:123-126 does: recordBreakerTrip: vi.fn(), updateBreakerTripEvents: vi.fn(), recordBreakerReset: vi.fn(() => true), selectTrippedBreakers: vi.fn(() => []). (Check the integration mock for the exact current set — "five breaker functions".)

## B. test/fork/deliberateBuyReplay.fork.test.ts — "ETH_MAX_GAS_PRICE_GWEI is not configured on eth"
- Cause: the test builds its own chain config with `gas: template.gas` (:174,185). The template type omits maxGasPriceWei, antiRugMaxGasPriceWei, priorityFeeStepWei, priorityFeeFloorWei (src/chainRegistry.ts:82; ETH template :243 has none); only buildChainRegistry fills them from env (:801-805, :967). reconciliation.ts:93-100 throws (via publicFeeOverrides, bot.ts:2185). Next blocker already there: buildReconcileConfig (reconciliation.ts ~800-803) throws without tip floor/step.
- Introduced: 5eb04cf4 (24-12 Task 5, ceilings) and 9ba6384e (24-12 Task 6, tip floor/step), 2026-11-17.
- Fix: take gas from the registry — `buildChainRegistry().get('eth').gas` (carries test/.env.test's 100/300 gwei ceilings and 1/1 gwei tip), or better build the whole chain from the registry and override only the test's own choices, as test/fork/phase24/production-sell-replay.fork.test.ts:188-191 does. Also pin the next block's base fee after each hardhat_reset as production-sell-replay does (hardhat_setNextBlockBaseFeePerGas 10 gwei, :134, :208-212): May-2023 base fees ran above 100 gwei, so without the pin the LADYS buy at block 17216118 would likely be refused by the ceiling (inference).

## C. Buy never lands — realLaunchReplay ×3, captureRehearsal ×1, exitStatePersistence test 2
- Cause: same as B. `gas: template.gas` at realLaunchReplay:203,215; captureRehearsal:218,229; exitStatePersistence:217,228. Passthrough strategy calls the same ceiling check (passthrough.ts:88) → throws → settleSnipeAfterError (bot.ts:5782-5792) records a zero-spend failure → no buy row. Evidence: two refused Telegram alerts per case (New Token, then TX failed), ~0.75 s per case, V3 case identical with no GoPlus warning. GoPlus THIRD_PARTY_HTTP_REFUSED warnings are by design (fixtures are 100% LP-burned); flashbots.simulate.revert lines come from the passing production-sell-replay rug cases.
- Fix: same gas + base-fee-pin fix as B in all three files.
- Separate cause, exitStatePersistence test 1 (`expected '[]' to be '[0]'`, :345): since d56adbba (24-17, 2026-11-20) serializeExitState always writes '[]' to partial_tiers_completed; completed tiers now go to partial_tiers_completed_targets by target value, e.g. '["2"]' (src/exitEngine.ts:407-426). Fix: assert partial_tiers_completed_targets === '["2"]' (whatever the fixture's tier target is — derive, don't guess) and partial_tiers_completed === '[]', and compare the targets column before/after restart. Test 2's comparison of partial_tiers_completed is now '[]' vs '[]' — add the targets column so it stays meaningful.
- Caveat: the SELL half of each lifecycle hasn't run on a fork since 2026-11-15 and Phase 24 changed the sell path heavily (24-16 floors/approvals): more drift may surface once the buy lands — that needs the operator's fork re-run to see.

## D. test/fork/honeypotDeploy.eth.fork.test.ts — getCode '0x'
- Address: buildChainRegistry().get('eth').honeypotChecker.deployedAddress (:51) → template default 0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD (chainRegistry.ts:261), matches contracts/ignition/deployments/chain-1/deployed_addresses.json. Ignition journal: deploy tx 0xe7096f6f… in block 25133489.
- Cause: setup.ts:34 forks latest (no pin), but other files hardhat_reset the shared node to 2023 blocks and never restore it (realLaunchReplay :255, captureRehearsal :331, deliberateBuyReplay :246, exitStatePersistence :418, antiRugDetector :670 HORSE 18401608, phase24/forkResults.ts:82). In run 2 honeypotDeploy ran right after antiRugDetector → read code before 25133489.
- Introduced: latent in 24-04's design (2db8aae6, 2026-11-14); exposed by 25-06's single invocation.
- Fix: in beforeAll, re-pin the node (hardhat_reset via resolveForkRpcUrl) to a recorded block at or after 25133489 (e.g. the Ignition receipt block from the journal), then read code there.

## E. test/fork/snipeLifecycle.test.ts — ~1000 ETH vs > 9990 ETH (run 1 only)
- Cause: :180-181 hard-codes > 9990 ETH assuming Hardhat's default 10000 (9cbb4f80). Fork account #0 is set to 1000 ETH by forkKit.prepareFork's default (phase24/forkKit.ts:95-99, a698d6c0, 24-04) and to 1,000,000 ETH by the replay files; order varies with Vitest's results cache (run 1: ufv07-v3-thin-quote ran just before).
- Fix: set the deployer balance in beforeAll and/or assert against the existing initialEthBalance (spent < 10 ETH); optionally pin a fork block so the file doesn't depend on what ran before.

## Process gap (record in the SUMMARY)
Phase 24 closed without re-running the handler-driven fork files after changing the code they exercise (24-12, 24-17, 24-19 after the last full fork run on 2026-11-15).
