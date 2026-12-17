// test/fork/exitStatePersistence.fork.test.ts
// Phase 21 / Plan 21-04 / EXIT-LIVE-02 — exit_state persists IDENTICALLY across
// an exit-monitor restart.
//
// WHAT THIS PROVES (the contract): the exit engine writes its strategy state to
// the `exit_state` table every poll cycle (src/exitEngine.ts:770/832/894 all call
// upsertExitState.run(serializeExitState(state))), and on restart resumeExitMonitor
// reloads it via getExitState.get(tradeId) -> deserializeExitState
// (src/exitEngine.ts:958-970). After a restart the strategy-state columns
// (high_water_mark, trailing_activated, partial_tiers_completed) — and
// volatility_samples — must be byte-for-byte identical. There is NO literal
// poll-counter / cursor column (RESEARCH Pitfall 1); "poll position" maps to
// these persisted strategy-state columns. The poll loop re-derives everything
// else from the current price each cycle.
// Since a7623c1b (plan 24-17 Task 3, AUD-EXIT-015, OD-36, D-30) the price probe and
// token decimals the entry was measured with are stored on the row too
// (probe_amount_raw, token_decimals) and must survive the restart unchanged; a row
// WITHOUT a stored probe is treated as written before schema 13 and re-baselined
// on resume (entry, HWM and trailing reset, one alert), so Test 1's hand-built row
// carries the probe and decimals every HEAD write path stores.
//
// RESTART SHAPE — SHAPE B (module-level), the DOCUMENTED FALLBACK (plan Open
// Question #4). We attempted-and-rejected SHAPE A (spawn the real bot process +
// OS SIGTERM) for TWO blocking reasons, both recorded in the SUMMARY:
//   1. PROD-KEY SAFETY (D-TEST-WALLET-FORKONLY): booting src/bot.ts
//      (startMultiChainBot) loads the production wallet key env var — the funded
//      prod wallet — at module init (src/utils/provider.ts:59,
//      src/chainRegistry.ts:1067). A test is forbidden from ever loading the prod
//      key. Shape A cannot honor the fork-only-wallet rule.
//   2. WINDOWS HAS NO REAL TERM SIGNAL (dev-host harness note): a graceful-term
//      signal terminates abruptly on win32 and child trees survive (port-8545
//      leak), so the gracefulShutdown -> closeDb() WAL-flush the term path relies
//      on does not run deterministically.
// Shape B exercises the SAME persistence contract (write-every-cycle upsert +
// reload-from-DB via resumeExitMonitor) without an OS signal: clearInterval /
// clearAllTimersForToken stands in for the process death (the in-memory state
// object is discarded; only the durable DB row survives), then resumeExitMonitor
// reloads PURELY from the DB. A hard/uncatchable kill is never used in either
// shape (the acceptance forbids it — a hard kill races the WAL flush under
// synchronous=NORMAL, db.ts:22).
//
// D-OP-DB-TRUTH / D-04: the observable effect is read from the exit_state DB row
// via getExitState (the engine's own prepared statement), NEVER an op-log line
// such as 'Resumed exit monitor from DB state'.
//
// SAFETY: requireRealMainnetGate() guards before any transaction
// (D-GATE-BOTH-LAYERS); the fork-only signer is FORK_ONLY_TEST_KEY (Hardhat
// account #0, zero real ETH); the production wallet key env var is NEVER loaded.
//
// SHARED-NODE HARNESS NOTE: all fork files share ONE Hardhat node (globalSetup,
// port 8545) and run SEQUENTIALLY (fileParallelism:false) as the same Hardhat
// account #0. This test sets up its own state, reads nonces fresh (via ethers),
// uses its OWN isolated DB (DB_PATH temp file), and hardhat_resets the fork for
// the live-buy case — it does not assume a pristine balance or file order.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// --- DB isolation + config: set BEFORE importing any src/ module. db.ts binds
// the SQLite singleton to process.env.DB_PATH at import; exitEngine/config read
// their values from env at module load. The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exitStatePersistence-'));
process.env.DB_PATH = path.join(TMP_DIR, 'persistence-test.db');
// Exit-engine config: a 2x:50 partial tier (so a partial tier can complete) +
// a tight trailing stop. Generous stop-loss so a stop-loss never fires and
// deletes the row mid-test (we pump-and-HOLD; price does not drop).
// The partial tier's target multiple: the expected exit_state.partial_tiers_completed_targets is derived
// from it (plan 24-17 stores completed tiers by target value, d56adbba).
const PARTIAL_TIER_TARGET = '2';
process.env.PARTIAL_SELL_TARGETS = `${PARTIAL_TIER_TARGET}x:50`;
process.env.STOP_LOSS_PCT = '90';
process.env.TRAILING_STOP_PCT = '15';
// Risk gate (canSnipe runs BEFORE the safety bank). Permissive so the live-buy
// case reaches the buy path (test-process env overrides, NOT a src/ change).
process.env.MAX_POSITION_SIZE = '1';
process.env.MAX_OPEN_POSITIONS = '50';
process.env.SNIPE_COOLDOWN_MS = '0';
process.env.DAILY_LOSS_PCT = '99';
process.env.MAX_TOTAL_EXPOSURE = '1000';

import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { resolveForkRpcUrl } from './helpers/forkRpcUrl.ts';
import { loadBotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';

const PROVIDER_URL = 'http://127.0.0.1:8545';
const FORK_RPC = resolveForkRpcUrl();
// Plan 25-26: after every hardhat_reset the next block's base fee is set to FORK_BASE_FEE_WEI, as
// test/fork/phase24/production-sell-replay.fork.test.ts pins it, and that block is mined so the
// latest block carries it. The bot prices every send from the latest block's base fee and refuses
// one above the chain's total gas-price ceiling (ETH_MAX_GAS_PRICE_GWEI, 100 gwei in test/.env.test,
// plan 24-12); the 2023 pinned blocks' own base fees can be above it. Pool and token state stay
// the pinned block's.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');

/** After a pin: the next block's base fee, mined, so the bot's fee read sees it (see FORK_BASE_FEE_WEI). */
async function pinForkBaseFee(p: ethers.JsonRpcProvider): Promise<void> {
    await p.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
    await p.send('evm_mine', []);
}

const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';

const HONEYPOT_CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');

// Reuse the proven BOBO fixture from Plan 21-03's realLaunches replay: an
// established, liquid ETH V2 token (LP 100% burned at settledForkBlock) that the
// REAL handler can buy. We drive its price >=2x to advance the engine's
// high_water_mark + activate the trailing stop through the REAL poll loop.
const BOBO_FIXTURE = path.resolve(import.meta.dirname, 'fixtures/realLaunches/eth-v2-partial.json');

interface LaunchFixture {
    slug: string;
    dexType: 'v2' | 'v3';
    tokenAddress: string;
    pairAddress: string | null;
    settledForkBlock: number | null;
    forkBlockNumber: number | null;
}

describe('Phase 21 plan 21-04 — exit_state persists identically across a restart (EXIT-LIVE-02)', () => {
    let provider: ethers.JsonRpcProvider;
    let wallet: ethers.Wallet;
    let thirdPartyFence: ThirdPartyHttpFence | null = null;
    // Assigned in beforeAll, which throws first when the artifact is missing, so no test body runs
    // without it (25-REVIEW IN-74: no body re-check).
    let checkerArtifact: { abi: unknown[]; bytecode: string };

    // Imported lazily AFTER DB_PATH is set (so they bind to the temp DB).
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let exitEngine: any;
    let dbMod: any;
    let exitManager: any;
    let chainRegistry: any;
    let bot: any;
    let detector: any;
    let registry: any;
    let readDb: any;
    /* eslint-enable @typescript-eslint/no-explicit-any */

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });

        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction. NEVER run
        // against real mainnet without ALLOW_REAL_MAINNET=1.
        // Plan 25-06 (AC-29): a tripped gate throws out of this hook, failing the file.
        await requireRealMainnetGate(provider);

        // Fork-only signer (D-TEST-WALLET-FORKONLY). NEVER the prod wallet key.
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);

        // A missing compiled artifact fails the run (plan 25-06, AC-28).
        if (!fs.existsSync(HONEYPOT_CHECKER_ARTIFACT)) {
            throw new Error(`compiled artifact missing: ${HONEYPOT_CHECKER_ARTIFACT} (test/fork/setup.ts compiles before the run)`);
        }
        checkerArtifact = JSON.parse(fs.readFileSync(HONEYPOT_CHECKER_ARTIFACT, 'utf-8'));

        // Plan 24-04 repair (AUD-TESTI-017's live third-party API leg): the real V2 handler's safety
        // bank calls the public Unicrypt lock API through axios; in the operator's first fork run that
        // was 16 live connections from this suite (ledger gate nonLoopbackAllowed 16). The fence refuses
        // every non-loopback axios request before any connection; the bot reads the refusal as the API
        // failing, as every live attempt did in that run, and takes its on-chain burn-check fallback.
        thirdPartyFence = fenceThirdPartyHttp((await import('axios')).default);
        exitEngine = await import('../../src/exit/exitEngine.ts');
        dbMod = await import('../../src/infra/db/index.ts');
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        chainRegistry = await import('../../src/chain/index.ts');
        bot = await loadBotModules();
        detector = await import('../../src/anti-rug/detector.ts');
        registry = await import('../../src/anti-rug/registry.ts');
        await initForTest();

        // Independent read-only handle to assert the DB row (the ground-truth
        // observable). Using a SEPARATE connection from the engine's singleton
        // proves the row is durable on disk, not just in the writer's cache.
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(process.env.DB_PATH as string, { readonly: true });
    }, 120000);

    afterAll(async () => {
        // 25-REVIEW IN-70 (as captureRehearsal, plan 25-26): the test body stops interval mining; if an
        // assertion failed before that, stop it here so it does not run on into the next fork file.
        try {
            await provider?.send('evm_setIntervalMining', [0]);
        } catch {
            /* best-effort */
        }
        thirdPartyFence?.remove();
        try {
            readDb?.close();
        } catch {
            /* best-effort */
        }
        try {
            fs.rmSync(TMP_DIR, { recursive: true, force: true });
        } catch {
            /* best-effort */
        }
    });

    /**
     * Read the exit_state row via a separate read-only connection (durable proof).
     * Includes the schema-v7 failed-held columns (exit_status / exit_failure_count,
     * Plan 21.2-03) so Test 3 can assert the `exit_failed_held` marker survives the
     * restart on disk — not just in the writer's cache.
     */
    function readExitStateRow(tradeId: number):
        | {
              trade_id: number;
              entry_price: number;
              high_water_mark: number;
              trailing_activated: number;
              partial_tiers_completed: string;
              partial_tiers_completed_targets: string | null;
              tiers_legacy: number;
              original_token_amount: string;
              urgency_start_ts: number;
              volatility_samples: string;
              probe_amount_raw: string | null;
              token_decimals: number | null;
              exit_status: string | null;
              exit_failure_count: number;
          }
        | undefined {
        return readDb.prepare('SELECT * FROM exit_state WHERE trade_id = ?').get(tradeId) as
            | {
                  trade_id: number;
                  entry_price: number;
                  high_water_mark: number;
                  trailing_activated: number;
                  partial_tiers_completed: string;
                  partial_tiers_completed_targets: string | null;
                  tiers_legacy: number;
                  original_token_amount: string;
                  urgency_start_ts: number;
                  volatility_samples: string;
                  probe_amount_raw: string | null;
                  token_decimals: number | null;
                  exit_status: string | null;
                  exit_failure_count: number;
              }
            | undefined;
    }

    /**
     * Build a real ChainContext for ETH on the fork (mirrors Plan 21-03's
     * realLaunchReplay). `mevStrategy:'passthrough'` so any buy/sell lands via a
     * direct send (a local fork has NO Flashbots relay). A TEST-SIDE ChainContext
     * choice, NOT a src/ change.
     */
    function buildForkChainContext(): {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ctx: any;
    } {
        // Plan 25-26: the chain is the bot's own registry chain (test/.env.test), so every field the
        // registry derives is the production one: gas carries plan 24-12's ceilings and tip floor/step
        // (5eb04cf4, 9ba6384e), which the template alone lacks. Only the test's own choices below
        // override it, as test/fork/phase24/production-sell-replay.fork.test.ts builds its chain.
        const eth = chainRegistry.buildChainRegistry().get('eth');
        if (!eth) throw new Error('exitStatePersistence setup: buildChainRegistry has no eth chain');
        const template = chainRegistry.CHAIN_TEMPLATES.eth;
        const chain = {
            ...eth,
            enabled: true,
            mevStrategy: 'passthrough' as const,
            mevConfig: { kind: 'passthrough' as const },
            snipeAmount: '0.05',
            maxCapital: '100',
            minLiquidityThreshold: template.defaultMinLiquidityThreshold,
            gasBuffer: template.defaultGasBuffer,
            blockAgeToleranceSec: template.defaultBlockAgeToleranceSec,
            honeypotChecker: {
                method: 'on-chain-contract' as const,
                deployedAddress: undefined as string | undefined,
                maxBuyTaxBps: 10000,
                maxSellTaxBps: 10000,
            },
            antiRug: {
                ...eth.antiRug,
                liveExecute: false,
                lpRemovalPct: 50,
                confirmBlocks: 0,
                circuitBreakerTriggers: 3,
                circuitBreakerWindowHours: 1,
                gasMultiplier: 2.0,
                backfillCapBlocks: 10,
                maxBackfillBlocks: 7200,
                allowlistV2: [],
                allowlistV3: [],
            },
        };
        // Minimal pino-shaped no-op logger (records nothing; the DB row is the
        // observable, not the log — D-OP-DB-TRUTH).
        const ctxLog: Record<string, unknown> = {};
        const noop = () => {};
        ctxLog.info = noop;
        ctxLog.warn = noop;
        ctxLog.error = noop;
        ctxLog.debug = noop;
        ctxLog.fatal = noop;
        ctxLog.child = () => ctxLog;
        const ctx = { chain, httpProvider: provider, wsProvider: null, wallet, log: ctxLog };
        return { ctx };
    }

    function getV2Dex(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ctx: any,
    ): { dexType: string; name: string } {
        return (ctx.chain.dexes as Array<{ dexType: string; name: string }>).find((d) => d.dexType === 'v2' && d.name === 'uniswap-v2') as {
            dexType: string;
            name: string;
        };
    }

    // =====================================================================
    // TEST 1 (PRIMARY, deterministic) — the EXIT-LIVE-02 persistence contract.
    //
    // Establishes NON-DEFAULT exit_state through the engine's OWN serialize +
    // persist call (serializeExitState + upsertExitState — the EXACT write the
    // poll loop makes at exitEngine.ts:770/832/894), snapshots the durable row,
    // simulates the restart at the module level (register an interval to model a
    // live monitor, then clearAllTimersForToken to drop it — process death:
    // in-memory state gone, DB row survives), reloads via resumeExitMonitor (the
    // REAL reload path: getExitState -> deserializeExitState), and asserts the
    // strategy-state columns are IDENTICAL pre/post.
    //
    // The seeded state carries the stored probe and decimals like every HEAD write
    // path (a7623c1b, plan 24-17 Task 3, AUD-EXIT-015, OD-36, D-30); without them
    // resume treats the row as pre-schema-13 and re-baselines it, so the HWM,
    // trailing flag, samples and entry would be reset by design, not carried over.
    //
    // Deterministic (no price/timing dependence) so it is the robust gate; Test 2
    // adds the higher-fidelity real-poll-loop variant.
    // =====================================================================
    it('reloads identical high_water_mark / trailing_activated / partial_tiers_completed after a module-level restart', async () => {
        // A real `trades` row so exit_state.trade_id satisfies its FK -> trades(id).
        // NOTE: since plan 24-09 Task 8 (AUD-DB-002, D-21, schema version 10) a buy's
        // amount_in is stored in WEI, matching the real buy path (src/bot.ts records
        // parseEther(ctx.chain.snipeAmount)); the risk readers (src/utils/db.ts
        // totalExposureWei / dailyRealizedLossWei) read it as wei and refuse decimal
        // text, so the seed is the wei of 0.05 ETH for the live-buy test that shares
        // this isolated DB. status='sold' so this synthetic row counts as a CLOSED position
        // (zero open-count, zero exposure) and never perturbs Test 2's risk gate.
        const token = '0x' + 'ab'.repeat(20); // deterministic non-pool token addr
        const info = dbMod.insertTrade.run({
            token: token.toLowerCase(),
            chain: 'eth',
            action: 'buy',
            txHash: '0x' + 'cd'.repeat(32),
            block: 1,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: ethers.parseEther('0.05').toString(), // wei (D-21) — see note above
            amountOut: null,
            gasCost: '0',
            priceAtAction: null,
            status: 'sold',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        });
        const tradeId = Number(info.lastInsertRowid);

        // Build NON-DEFAULT strategy state via the engine's own types: HWM
        // advanced well above entry, trailing ARMED, tier 0 COMPLETED, real
        // volatility samples. trailingActivated=true and a completed tier are the
        // exact "meaningful, not default" signals the acceptance requires.
        // Since a7623c1b (plan 24-17 Task 3, AUD-EXIT-015, OD-36, D-30) the state also carries the
        // probe and decimals, as startExitMonitor builds it (src/exitEngine.ts, `probeAmountRaw =
        // probeAmountFor(originalTokenAmount)` and the decimals read once at arming): every HEAD write
        // path stores them, and a row without a stored probe is re-baselined on resume as a
        // pre-schema-13 row. sellTaxBps is left out: startExitMonitor stores it only when the buy
        // measured one.
        const entryPrice = 1_000_000;
        const tracker = new exitEngine.VolatilityTracker();
        for (const p of [1_000_000, 1_400_000, 1_900_000, 2_100_000, 2_050_000]) {
            tracker.addSample(p);
        }
        const originalTokenAmount = 1_000_000_000_000_000_000_000n;
        const preState = {
            tradeId,
            entryPrice,
            highWaterMark: 2_100_000, // advanced (>2x entry)
            trailingActivated: true, // ARMED (non-default)
            completedTierIndices: new Set<number>([0]), // tier 0 completed (non-default)
            originalTokenAmount,
            urgencyStartTs: Date.now() - 60_000,
            volatilityTracker: tracker,
            probeAmountRaw: exitEngine.probeAmountFor(originalTokenAmount) as bigint,
            tokenDecimals: 18,
        };

        // Persist through the engine's REAL write path (the same call the poll
        // loop makes). This is NOT hand-rolled SQL — it routes through
        // serializeExitState + the engine's upsertExitState prepared statement.
        dbMod.upsertExitState.run(exitEngine.serializeExitState(preState));

        // Snapshot the DURABLE row (separate read-only connection).
        const pre = readExitStateRow(tradeId);
        expect(pre, 'exit_state row must exist pre-restart').toBeTruthy();
        // Guard: the snapshot is genuinely non-default (meaningful assertion).
        expect(pre!.trailing_activated).toBe(1);
        // Since d56adbba (plan 24-17 Task 9, AUD-EXIT-025, D-36) a completed tier is stored by target value in
        // partial_tiers_completed_targets; the legacy index list is written as '[]' on every row.
        expect(exitEngine.exitConfig.partialSellTiers[0]?.multiple, 'the engine loaded the test tier').toBe(Number(PARTIAL_TIER_TARGET));
        expect(pre!.partial_tiers_completed_targets).toBe(JSON.stringify([PARTIAL_TIER_TARGET]));
        expect(pre!.partial_tiers_completed).toBe('[]');
        expect(pre!.tiers_legacy).toBe(0);
        expect(pre!.high_water_mark).toBeGreaterThan(pre!.entry_price);
        // a7623c1b / D-30: the row carries a stored probe (not a pre-schema-13 row resume would re-baseline).
        expect(pre!.probe_amount_raw, 'the seeded row must store the probe, as every HEAD write path does').not.toBeNull();

        // --- RESTART (Shape B, module-level) -------------------------------
        // Model a live monitor: register an interval, then drop it +
        // discard the in-memory state object. This is the "process died" analog
        // (no OS signal; no hard kill). The durable DB row is all that survives.
        const fakeInterval = setInterval(() => {}, 1_000_000);
        exitManager.registerExitMonitor('eth', token, fakeInterval);
        exitManager.clearAllTimersForToken('eth', token); // clears + deletes registry entry
        // preState is now out of scope for the engine — only the DB persists.

        // --- RELOAD (the REAL reload path) ---------------------------------
        // resumeExitMonitor reads getExitState.get(tradeId), deserializes, logs
        // 'Resumed exit monitor from DB state', and starts a fresh interval.
        const { ctx } = buildForkChainContext();
        const dex = getV2Dex(ctx);
        await exitEngine.resumeExitMonitor(ctx, dex, token, null, '0.05', { kind: 'trade', tradeId: tradeId });
        // Immediately stop the freshly-started interval so a later 5s poll tick
        // cannot mutate state (and so the timer does not leak into other files).
        // NB: even if a tick fired first, queryPrice on this non-pool token
        // returns null -> 'continue' (no mutation), and any re-persist would write
        // the SAME values — the assertion is robust either way.
        exitManager.clearAllTimersForToken('eth', token);

        // --- ASSERT: columns IDENTICAL pre/post (DB row, not a log) ---------
        const post = readExitStateRow(tradeId);
        expect(post, 'exit_state row must still exist post-restart').toBeTruthy();

        expect(post!.high_water_mark).toBe(pre!.high_water_mark);
        expect(post!.trailing_activated).toBe(pre!.trailing_activated);
        expect(post!.partial_tiers_completed).toBe(pre!.partial_tiers_completed);
        expect(post!.partial_tiers_completed_targets).toBe(pre!.partial_tiers_completed_targets);
        expect(post!.tiers_legacy).toBe(pre!.tiers_legacy);
        // volatility_samples is also part of the persisted strategy state.
        expect(post!.volatility_samples).toBe(pre!.volatility_samples);
        // And the non-strategy columns the engine carries forward.
        expect(post!.entry_price).toBe(pre!.entry_price);
        expect(post!.original_token_amount).toBe(pre!.original_token_amount);
        // a7623c1b / D-30: the probe and decimals the entry was measured with are carried forward too.
        expect(post!.probe_amount_raw).toBe(pre!.probe_amount_raw);
        expect(post!.token_decimals).toBe(pre!.token_decimals);

        // Prove the REAL reload round-trip (getExitState -> deserializeExitState,
        // exactly what resumeExitMonitor does internally) reproduces the values.
        const reloaded = exitEngine.deserializeExitState(post!);
        expect(reloaded.highWaterMark).toBe(preState.highWaterMark);
        expect(reloaded.trailingActivated).toBe(preState.trailingActivated);
        expect(Array.from(reloaded.completedTierIndices as Set<number>)).toEqual([0]);
        expect(reloaded.tiersLegacy).toBe(false);
        expect(reloaded.extraCompletedTargets).toEqual([]);
        expect(reloaded.entryPrice).toBe(preState.entryPrice);
        expect(reloaded.probeAmountRaw).toBe(preState.probeAmountRaw);
    }, 60000);

    // =====================================================================
    // TEST 2 (higher fidelity) — state ESTABLISHED BY THE REAL POLL LOOP.
    //
    // A real fork buy via the REAL handler (handleNewPairForChain, BOBO fixture),
    // then a whale pump >=2x so the engine's OWN poll loop (started by
    // startExitMonitor) advances high_water_mark + activates the trailing stop
    // through pollExitStrategy and persists every cycle. We pump-and-HOLD (price
    // does not drop) so no trailing/stop-loss exit fires and deletes the row. Then
    // the SAME module-level restart + resumeExitMonitor reload, asserting the
    // strategy-state columns are identical pre/post.
    //
    // If the live buy/pump is environment-sensitive on the shared node, Test 1
    // remains the deterministic gate for the EXIT-LIVE-02 contract; this test
    // documents and exercises the genuine poll-loop write path.
    // =====================================================================
    it('reloads identical columns when state was advanced by the REAL exit-monitor poll loop', async () => {
        const fixture: LaunchFixture = JSON.parse(fs.readFileSync(BOBO_FIXTURE, 'utf-8'));
        const forkBlock = fixture.settledForkBlock ?? fixture.forkBlockNumber;
        expect(forkBlock, 'BOBO fixture must carry a resolved fork pin').not.toBeNull();
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress as string;

        // Clean fork at the settled tradeable block; fund the fork-only wallet;
        // interval-mine so passthrough tx.wait(3) confirmations advance.
        await provider.send('hardhat_reset', [{ forking: { jsonRpcUrl: FORK_RPC, blockNumber: forkBlock } }]);
        await pinForkBaseFee(provider);
        await provider.send('hardhat_setBalance', [wallet.address, '0x' + ethers.parseEther('1000000').toString(16)]);
        await provider.send('evm_setIntervalMining', [500]);

        // Deploy the HoneypotChecker the gate calls.
        const factory = new ethers.ContractFactory(checkerArtifact.abi as ethers.InterfaceAbi, checkerArtifact.bytecode, wallet);
        const checker = await factory.deploy();
        await checker.waitForDeployment();
        const checkerAddress = await checker.getAddress();

        const { ctx } = buildForkChainContext();
        ctx.chain.honeypotChecker.deployedAddress = checkerAddress;
        const dex = getV2Dex(ctx);

        // REAL handler buy (EXACT bot.ts:909 arg order). NOT a manual swap.
        await bot.handleNewPairForChain(ctx, dex, token, WETH, pair);
        const buyRow = readDb.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1").get(token.toLowerCase()) as
            { id: number } | undefined;
        expect(buyRow, 'REAL handler must have produced a buy row').toBeTruthy();
        const tradeId = buyRow!.id;

        // Token balance received from the buy = original amount for the monitor.
        const erc20 = new ethers.Contract(token, ['function balanceOf(address) view returns (uint256)'], provider);
        const balance: bigint = await erc20.balanceOf(wallet.address);
        expect(balance > 0n, 'fork-only wallet must hold the bought token').toBe(true);

        // Start the REAL exit monitor (entry price queried at the current,
        // pre-pump pool price; persists initial state; starts the 5s poll loop).
        await exitEngine.startExitMonitor(ctx, dex, token, null, '0.05', { kind: 'trade', tradeId: tradeId }, balance);

        // Pump the pool >=2x via a funded whale (a DIFFERENT actor than the bot;
        // does NOT replace the bot's REAL buy). swapETHForExactTokens removes most
        // of the token reserve, pushing WETH/token price far past 2x.
        const whale = ethers.Wallet.createRandom().connect(provider);
        await provider.send('hardhat_setBalance', [whale.address, '0x' + ethers.parseEther('5000000').toString(16)]);
        const pairC = new ethers.Contract(
            pair,
            ['function getReserves() view returns (uint112,uint112,uint32)', 'function token0() view returns (address)'],
            provider,
        );
        const reserves = await pairC.getReserves();
        const token0 = (await pairC.token0()) as string;
        const tokenReserve = token0.toLowerCase() === token.toLowerCase() ? (reserves[0] as bigint) : (reserves[1] as bigint);
        const router = new ethers.Contract(UNISWAP_V2_ROUTER, ['function swapETHForExactTokens(uint,address[],address,uint) payable returns (uint[])'], whale);
        const pumpTx = await router.swapETHForExactTokens((tokenReserve * 70n) / 100n, [WETH, token], whale.address, Math.floor(Date.now() / 1000) + 600, {
            value: ethers.parseEther('1000000'),
        });
        await pumpTx.wait();

        // Let the REAL poll loop run a few 5s cycles so high_water_mark catches
        // the pump and trailing_activated flips at >=2x. We pump-and-HOLD (no
        // price drop) so the trailing stop's trigger (HWM*(1-pct)) stays below the
        // current price and no exit fires (which would deleteExitState).
        // Poll until trailing_activated flips (bounded), reading the durable row.
        const deadline = Date.now() + 40_000;
        let pre = readExitStateRow(tradeId);
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 5000));
            pre = readExitStateRow(tradeId);
            if (pre && pre.trailing_activated === 1 && pre.high_water_mark > pre.entry_price) break;
        }

        // Stop the live monitor (and stop interval mining so the node settles).
        exitManager.clearAllTimersForToken('eth', token);
        await provider.send('evm_setIntervalMining', [0]);

        // The poll loop must have advanced state to NON-DEFAULT (meaningful):
        // trailing armed after the >=2x pump, HWM above entry. If the row is gone,
        // an exit fired (price dropped) — that is a different scenario, surfaced
        // loudly rather than silently passed.
        expect(pre, 'exit_state row must still be open (no exit fired) after the pump-and-hold').toBeTruthy();
        expect(pre!.high_water_mark).toBeGreaterThan(pre!.entry_price);
        expect(pre!.trailing_activated).toBe(1);

        // --- RESTART (Shape B, module-level) + RELOAD ----------------------
        const fakeInterval = setInterval(() => {}, 1_000_000);
        exitManager.registerExitMonitor('eth', token, fakeInterval);
        exitManager.clearAllTimersForToken('eth', token);

        await exitEngine.resumeExitMonitor(ctx, dex, token, null, '0.05', { kind: 'trade', tradeId: tradeId });
        exitManager.clearAllTimersForToken('eth', token);

        // --- ASSERT: columns IDENTICAL pre/post (DB row, not a log) ---------
        const post = readExitStateRow(tradeId);
        expect(post, 'exit_state row must still exist post-restart').toBeTruthy();
        expect(post!.high_water_mark).toBe(pre!.high_water_mark);
        expect(post!.trailing_activated).toBe(pre!.trailing_activated);
        expect(post!.partial_tiers_completed).toBe(pre!.partial_tiers_completed);
        // Plan 24-17 (d56adbba): completed tiers live in the target column; compare it so the check stays meaningful.
        expect(post!.partial_tiers_completed_targets).toBe(pre!.partial_tiers_completed_targets);
        expect(post!.volatility_samples).toBe(pre!.volatility_samples);
        expect(post!.entry_price).toBe(pre!.entry_price);
    }, 120000);

    // =====================================================================
    // TEST 3 (Phase 21.2 / Plans 21.2-10 + 21.2-11 / STOP-THE-LINE-04-D / S-1 /
    // D-PERSIST-FAILED-HELD) —— a restart RESUMES an `exit_failed_held` row into
    //    monitoring + re-registers anti-rug (the crown-jewel restart-resume invariant).
    //
    // THE CONTRACT (RESEARCH.md:469 + 21.2-07-SUMMARY.md:166): on a reboot, a
    // still-held FAILED exit (`exit_status='exit_failed_held'`, persisted by
    // keepMonitoringFailedHeld via markExitFailedHeld) must RE-ENTER monitoring
    // (a poll timer is re-armed) AND RE-REGISTER anti-rug. This is the exact
    // protection the LADYS harm proved was missing: a still-held position that
    // failed its exit must NOT lose rug coverage just because the process died.
    //
    // S-1 CLOSED (Plan 21.2-11): 21.2-10 PROVED this contract was UNWIRED — the
    // reboot scans filtered `status='pending'` only, dropping the trades.status=
    // 'failed' failed-held row (D.1 then asserted that gap as `false`). 21.2-11
    // wired the READ side (getResumeExitMonitorTrades / getResumeAntiRugTrades union
    // the exit_failed_held set back in by exit_status), so D.1 below is FLIPPED to
    // prove the fix against the EXACT production statements.
    //
    // FIDELITY — this test drives the REAL reboot-resume MECHANISM (the exact
    // production prepared statements the bot's scans drive off) + the REAL engine
    // reload path (resumeExitMonitor + registerAntiRugPosition), so it proves the
    // contract through the production code, not a privileged hand-call that would
    // mask a scan gap.
    //
    // ROBUSTNESS — like TEST 1 (the deterministic gate), the position + its disk
    // state are established via the engine's OWN write statements (insertTrade +
    // serializeExitState/upsertExitState + upsertLpBaseline + markExitFailedHeld),
    // NOT via a live archive buy. The deep-archive fork pins (block ~17.2M) make a
    // live buy/sell RPC-tier-sensitive on a throttled endpoint; the restart-resume
    // CONTRACT under test is price/timing-INDEPENDENT, so it must not inherit that
    // fragility (D-QUALITY-FIRST: the higher-quality, deterministic gate). The token
    // address is the real BOBO fixture address (so the registry key is realistic)
    // but no on-chain buy/sell is required to exercise the resume path.
    //
    // D-OP-DB-TRUTH: the persisted `exit_status='exit_failed_held'` marker is read
    // from the DB row via the separate read-only connection — never an op-log line.
    // =====================================================================
    it('a restart resumes an exit_failed_held row into monitoring + re-registers anti-rug', async () => {
        const fixture: LaunchFixture = JSON.parse(fs.readFileSync(BOBO_FIXTURE, 'utf-8'));
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress as string;

        // A fork ChainContext (wsProvider:null → registerAntiRugPosition's
        // startChainAntiRugListener takes the HTTP-polling fallback). We assert
        // registration via the positionRegistry observable (getRegisteredPositions),
        // NOT by waiting on a WS/HTTP event — the registry is the ground truth.
        const { ctx } = buildForkChainContext();
        const dex = getV2Dex(ctx);

        // --- STEP A: synthesize the position via the engine's OWN write statements
        // (the deterministic idiom Test 1 uses). insertTrade gives exit_state a real
        // FK target; upsertExitState persists monitoring state through the engine's
        // serialize path; upsertLpBaseline gives registerAntiRugPosition the baseline
        // it requires (loadLpBaseline). amount_in is NATIVE ETH units (not wei),
        // matching the real buy path (bot.ts:432) so the risk-gate exposure sum is
        // not corrupted for any sibling test sharing this isolated DB.
        const info = dbMod.insertTrade.run({
            token: token.toLowerCase(),
            chain: 'eth',
            action: 'buy',
            txHash: '0x' + 'ef'.repeat(32),
            block: fixture.settledForkBlock ?? 1,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: ethers.parseEther('0.05').toString(), // wei (plan 24-09 Task 8, D-21)
            amountOut: null,
            gasCost: '0',
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        });
        const tradeId = Number(info.lastInsertRowid);

        // Persist monitoring state through the engine's REAL write path (the same
        // serializeExitState + upsertExitState the poll loop makes every cycle).
        const entryPrice = 1_000_000;
        const tracker = new exitEngine.VolatilityTracker();
        for (const p of [1_000_000, 1_300_000, 1_500_000]) tracker.addSample(p);
        // 25-REVIEW WR-71: the HEAD row shape, with the probe and decimals every HEAD write path
        // stores (as Test 1 seeds since 2c107622). A probe-less row is pre-schema-13 and would be
        // re-baselined on resume, discarding the high-water mark and trailing state below.
        const originalTokenAmount = 1_000_000_000_000_000_000_000n;
        dbMod.upsertExitState.run(
            exitEngine.serializeExitState({
                tradeId,
                entryPrice,
                highWaterMark: 1_500_000,
                trailingActivated: true,
                completedTierIndices: new Set<number>(),
                originalTokenAmount,
                urgencyStartTs: Date.now() - 30_000,
                volatilityTracker: tracker,
                probeAmountRaw: exitEngine.probeAmountFor(originalTokenAmount) as bigint,
                tokenDecimals: 18,
            }),
        );

        // The lp_baseline row registerAntiRugPosition requires (loadLpBaseline). A
        // synthesized V2 baseline — the values are not exercised by the resume path,
        // only the row's existence + pair address are (the register precondition).
        dbMod.upsertLpBaseline.run({
            tradeId,
            poolType: 'v2',
            pairOrPoolAddress: pair.toLowerCase(),
            v2Token0Reserve: '1000000000000000000000',
            v2Token1Reserve: '80000000000000000000',
            v2LpTotalSupply: '1000000000000000000',
            v3ActiveLiquidity: null,
            v3TickAtSnapshot: null,
            v3PositionNftId: null,
            v3FeeTier: null,
            snapshotBlock: fixture.settledForkBlock ?? 1,
            snapshotTs: Math.floor(Date.now() / 1000),
        });
        const baselineRow = readDb.prepare('SELECT trade_id FROM lp_baseline WHERE trade_id = ?').get(tradeId) as { trade_id: number } | undefined;
        expect(baselineRow, 'lp_baseline row must exist (the anti-rug register precondition)').toBeTruthy();

        // --- STEP B: reproduce the failed-held catch OUTCOME on disk via the
        // engine's OWN write statements — EXACTLY what executeFullSell's
        // balance-truth catch does on a still-held thrown sell (exitEngine.ts:
        // 1054 updateTradeStatus('failed') + 1055 keepMonitoringFailedHeld ->
        // markExitFailedHeld). markExitFailedHeld stamps exit_status=
        // 'exit_failed_held' + bumps exit_failure_count; updateTradeStatus flips
        // trades.status pending->failed. We do NOT delete exit_state and do NOT
        // unsubscribe anti-rug (the keep-monitoring invariant).
        // Phase 24 plan 24-09 (AUD-DB-003, AUD-API-001; OD-64, D-23): the catch path no longer
        // writes trades.status 'failed' for a still-held position; the row stays 'pending' and
        // exit_state carries the failure, so this reproduction writes exit_state only.
        dbMod.markExitFailedHeld.run(tradeId);

        // The failed-held marker must be DURABLE on disk (separate read-only
        // connection) before the simulated process death — this is the ground
        // truth the restart must reload from (D-OP-DB-TRUTH).
        const persisted = readExitStateRow(tradeId);
        expect(persisted, 'exit_state row must survive a failed-held exit (NOT deleted)').toBeTruthy();
        expect(persisted!.exit_status).toBe('exit_failed_held');
        expect(persisted!.exit_failure_count).toBeGreaterThanOrEqual(1);

        // --- STEP C: RESTART (Shape B, module-level). Drop the in-memory monitor
        // timer + the in-memory anti-rug registry — the "process died" analog. Only
        // the durable DB rows (exit_state + trades + lp_baseline) survive.
        exitManager.clearAllTimersForToken('eth', token);
        detector._resetRegistryForTesting(); // wipes positionRegistry + chainState (process death)
        expect(exitManager.hasExitMonitorTimer('eth', token), 'post-death: the poll timer must be gone (in-memory state discarded)').toBe(false);
        expect(
            registry.getRegisteredPositions('eth').some((p: { tradeId: number }) => p.tradeId === tradeId),
            'post-death: anti-rug must be unregistered (in-memory registry discarded)',
        ).toBe(false);

        // =================================================================
        // STEP D — the reboot-resume. Split into TWO sub-steps that, together,
        // separate "does the bot's reboot SCAN actually select this row" (D.1, the
        // production gate) from "does the resume WIRING work end-to-end" (D.2).
        //
        // Phase 21.2-11 / S-1 CLOSED: the gap the 21.2-10 rehearsal CONFIRMED — that
        // the pending-only reboot scans dropped the failed-held row — is now FIXED.
        // The two reboot scans read getResumeExitMonitorTrades / getResumeAntiRugTrades
        // (src/utils/db.ts), which UNION the exit_failed_held set back in by exit_status,
        // regardless of trades.status='failed'. D.1 below PROVES it against the EXACT
        // production statements (the same prepared statements bot.ts now calls), bound
        // to this isolated DB via dbMod — flipped from the 21.2-10 documenting
        // assertion to a real proof.
        // =================================================================

        // -----------------------------------------------------------------
        // D.1 — the PRODUCTION reboot scans now RE-ENTER the failed-held row.
        //
        // These are the EXACT prepared statements the bot's reboot scans drive off
        // (resumeMultiChainMonitoring -> getResumeExitMonitorTrades;
        // resumeAntiRugMonitoring -> getResumeAntiRugTrades), imported from the
        // production module and bound to this test's isolated DB. Before 21.2-11 they
        // were a `status='pending'`-only filter that DROPPED a trades.status='failed'
        // failed-held row (the CONFIRMED LADYS-class gap); now they union
        // `exit_status='exit_failed_held'` so the row survives the reboot scan.
        // -----------------------------------------------------------------
        const prodExitScanHit = (dbMod.getResumeExitMonitorTrades.all() as Array<{ id: number; is_failed_held: number }>).some(
            (r) => r.id === tradeId && r.is_failed_held === 1,
        );
        const prodAntiRugScanHit = (dbMod.getResumeAntiRugTrades.all() as Array<{ id: number; is_failed_held: number }>).some(
            (r) => r.id === tradeId && r.is_failed_held === 1,
        );
        // FIXED-BEHAVIOR ASSERTION (S-1 closed): BOTH production reboot scans now
        // re-enter the failed-held row (flagged is_failed_held=1). This is the 21.2-10
        // D.1 placeholder flipped from `false` (documenting the gap) to `true` (proving
        // the fix). Since plan 24-09 (D-23) the row is 'pending' and the scans select
        // pending buys only (no union); is_failed_held still flags it from exit_state.
        expect(prodExitScanHit, 'STOP-THE-LINE-04-D (S-1 fixed): production resumeMultiChainMonitoring scan MUST re-enter the exit_failed_held row').toBe(true);
        expect(prodAntiRugScanHit, 'STOP-THE-LINE-04-D (S-1 fixed): production resumeAntiRugMonitoring scan MUST re-enter the exit_failed_held row').toBe(true);

        // -----------------------------------------------------------------
        // D.2 — the engine-level resume WIRING, driven by the SAME production scan
        // statement the bot uses (getResumeAntiRugTrades). GIVEN the failed-held row
        // the production scan now hands back (by exit_status / trade_id, the durable
        // identity that survives the restart), the engine's OWN reload path must
        // (a) re-arm the routine poll timer via the REAL resumeExitMonitor
        // (getExitState -> deserializeExitState -> setInterval) and (b) re-register
        // anti-rug via the REAL registerAntiRugPosition (loadLpBaseline ->
        // positionRegistry). This proves the keep-monitoring state is genuinely
        // RESUMABLE from disk end-to-end through the production scan.
        const resumeRows = (
            dbMod.getResumeAntiRugTrades.all() as Array<{
                id: number;
                token: string;
                pool_type: 'v2' | 'v3';
                fee_tier: number | null;
                pair_or_pool_address: string;
                is_failed_held: number;
            }>
        ).filter((r) => r.id === tradeId);
        // The production anti-rug scan DOES find the failed-held row — proving the
        // durable identity to resume from is present on disk AND selected by the
        // production predicate.
        expect(
            resumeRows.some((r) => r.id === tradeId && r.is_failed_held === 1),
            'the production getResumeAntiRugTrades scan MUST find the exit_failed_held row (flagged is_failed_held)',
        ).toBe(true);
        for (const r of resumeRows) {
            const rdex = ctx.chain.dexes.find((d: { dexType: string }) => d.dexType === r.pool_type);
            // (a) re-arm the routine poll timer (the REAL reload path).
            await exitEngine.resumeExitMonitor(ctx, rdex, r.token, r.fee_tier, ctx.chain.snipeAmount, { kind: 'trade', tradeId: r.id });
            // (b) re-register anti-rug (the REAL register path).
            await detector.registerAntiRugPosition(ctx, rdex, r.token, r.pair_or_pool_address, { kind: 'trade', tradeId: r.id }, r.fee_tier);
        }

        // --- ASSERT (the resume contract, observed from the engine's OWN registries,
        // never an op-log line — D-OP-DB-TRUTH): the failed-held row RE-ENTERED
        // monitoring AND anti-rug was RE-REGISTERED.
        expect(exitManager.hasExitMonitorTimer('eth', token), 'resume MUST re-arm the routine poll timer for the exit_failed_held position').toBe(true);
        const reRegistered = registry.getRegisteredPositions('eth').some((p: { tradeId: number }) => p.tradeId === tradeId);
        expect(reRegistered, 'resume MUST re-register anti-rug for the exit_failed_held position (the LADYS-class crown-jewel invariant)').toBe(true);

        // The failed-held marker + failure counter survived the restart on disk
        // (resume does NOT clear them — only a genuine close deleteExitState does).
        const postResume = readExitStateRow(tradeId);
        expect(postResume, 'exit_state row must still exist after the restart-resume').toBeTruthy();
        expect(postResume!.exit_status).toBe('exit_failed_held');
        expect(postResume!.exit_failure_count).toBe(persisted!.exit_failure_count);
        // WR-71: the strategy state survived the failed-held resume (the production resume, not the
        // legacy re-baseline, which nulls the high-water mark and clears trailing). The mark can only
        // rise if a poll ran before this read.
        expect(postResume!.probe_amount_raw, 'resume took the HEAD-shape path (probe kept)').not.toBeNull();
        expect(postResume!.high_water_mark, 'the high-water mark survives a failed-held resume').toBeGreaterThanOrEqual(1_500_000);
        expect(postResume!.trailing_activated, 'trailing stays activated across a failed-held resume').toBe(1);

        // --- CLEANUP: stop the freshly-armed poll timer + the anti-rug registry so
        // no timer/HTTP-poll closure leaks into the next fork file (shared node).
        exitManager.clearAllTimersForToken('eth', token);
        detector._resetRegistryForTesting();
    }, 180000);
});
