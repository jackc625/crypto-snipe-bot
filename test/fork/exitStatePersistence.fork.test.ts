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
//
// Phase 28 plan 28-30 (AUD-TESTI-026): Test 3 no longer re-implements the resume loop. It calls the bot's own
// resumeMultiChainMonitoring and resumeAntiRugMonitoring on a failed-held position bought on the chain's SECOND V2
// dex (sushiswap-v2) for an amount other than the snipe amount, and asserts the dex and probe amount the resumed
// monitor and detector use: the anti-rug registration's dex, and the monitor's price quote (a getAmountsOut call to
// the sushiswap router for the stored probe, recorded by the test's provider). Before, the test picked the first dex
// of the pool type and passed the snipe amount exactly as the then-production code did (AUD-EXIT-013, AUD-EXIT-015,
// AUD-ANTIRUG-011, fixed in Phase 24), so it pinned the bugs as the expected restart. The file is typed, its
// settings go through vi.stubEnv.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type BetterSqlite3 from 'better-sqlite3';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { forkEthChain, forkEthContext, silentLogger, uniswapV2Dex } from './helpers/forkChain.ts';
import { loadArtifact, deployArtifact, sendCall, readCall, readAddress, readBigint, waitFor, type Artifact } from './helpers/forkCall.ts';
import { pinFork, validateForkFixture } from './phase24/forkResults.ts';
import { seedTokenBalance, fixtureFile, deadlineFrom, ERC20_RW_ABI, WETH, V2_ROUTER } from './phase24/forkKit.ts';
import { loadBotModules, type BotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';
import type { ChainContext, DexConfigV2 } from '../../src/chain/index.ts';
import type { ExitStateRow } from '../../src/exit/exitEngine.ts';

// --- DB isolation + config, stubbed BEFORE any src/ module loads (the database and the exit config read them at
// init). The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exitStatePersistence-'));
const DB_FILE = path.join(TMP_DIR, 'persistence-test.db');
vi.stubEnv('DB_PATH', DB_FILE);
// A 2x:50 partial tier (so a tier can complete) and a tight trailing stop; a generous stop-loss so no stop-loss fires
// and deletes the row mid-test (the tests pump and hold). The tier's target multiple gives the expected
// exit_state.partial_tiers_completed_targets (plan 24-17 stores completed tiers by target value, d56adbba).
const PARTIAL_TIER_TARGET = '2';
vi.stubEnv('PARTIAL_SELL_TARGETS', `${PARTIAL_TIER_TARGET}x:50`);
vi.stubEnv('STOP_LOSS_PCT', '90');
vi.stubEnv('TRAILING_STOP_PCT', '15');
// Permissive risk settings so the live-buy case reaches the buy path (canSnipe runs before the safety bank).
vi.stubEnv('MAX_POSITION_SIZE', '1');
vi.stubEnv('MAX_OPEN_POSITIONS', '50');
vi.stubEnv('SNIPE_COOLDOWN_MS', '0');
vi.stubEnv('DAILY_LOSS_PCT', '99');
vi.stubEnv('MAX_TOTAL_EXPOSURE', '1000');

const PROVIDER_URL = 'http://127.0.0.1:8545';
// Plan 25-26: after every pin the next block's base fee is set to 10 gwei and mined, so the bot's fee read stays
// under the chain's 100 gwei ceiling (test/.env.test); the 2023 pinned blocks' own base fees can be above it.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');
const HONEYPOT_CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');

const V2_PAIR_ABI = ['function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)', 'function token0() view returns (address)'];
const V2_WHALE_ABI = ['function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)'];
const ROUTER_QUOTE = new ethers.Interface(['function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)']);

/**
 * The proven BOBO fixture (Plan 21-03 realLaunches): an established, liquid ETH V2 token (LP 100 % burned at the
 * settled block) the REAL handler can buy.
 */
interface LaunchFixture {
    tokenAddress: string;
    pairAddress: string;
    settledForkBlock: number;
}

/** The exit_state row as persisted (the engine's row shape plus the failed-held columns, schema 7). */
interface PersistedExitState extends ExitStateRow {
    exit_status: string | null;
    exit_failure_count: number;
}

/** One field of a row the restart scans return (their statements are untyped). */
function field(row: unknown, key: string): unknown {
    if (typeof row !== 'object' || row === null) return undefined;
    const v: unknown = Reflect.get(row, key);
    return v;
}

/**
 * The local fork provider, recording every eth_call target and calldata, so a test can see which router the exit
 * monitor quotes through and for what amount. A real JsonRpcProvider: every call still goes to the node.
 */
class RecordingForkProvider extends ethers.JsonRpcProvider {
    readonly calls: { to: string; data: string }[] = [];

    override async call(tx: ethers.TransactionRequest): Promise<string> {
        if (typeof tx.to === 'string' && typeof tx.data === 'string') this.calls.push({ to: tx.to.toLowerCase(), data: tx.data });
        return super.call(tx);
    }
}

describe('Phase 21 plan 21-04 — exit_state persists identically across a restart (EXIT-LIVE-02)', () => {
    let provider: RecordingForkProvider;
    let wallet: ethers.Wallet;
    let thirdPartyFence: ThirdPartyHttpFence | null = null;
    let checkerArtifact: Artifact;
    // Loaded in beforeAll, after the env stubs above.
    let exitEngine: typeof import('../../src/exit/exitEngine.ts');
    let dbMod: typeof import('../../src/infra/db/index.ts');
    let exitManager: typeof import('../../src/infra/concurrency/exitManager.ts');
    let chainRegistry: typeof import('../../src/chain/index.ts');
    let bot: BotModules;
    let detector: typeof import('../../src/anti-rug/detector.ts');
    let registry: typeof import('../../src/anti-rug/registry.ts');
    let readDb: BetterSqlite3.Database | null = null;

    beforeAll(async () => {
        provider = new RecordingForkProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });
        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction (a tripped gate throws out of this hook, AC-29).
        await requireRealMainnetGate(provider);
        // Fork-only signer (D-TEST-WALLET-FORKONLY), never the prod wallet key.
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
        checkerArtifact = loadArtifact(HONEYPOT_CHECKER_ARTIFACT);
        // Plan 24-04 repair (AUD-TESTI-017's live third-party API leg): refuse every non-loopback axios request; the
        // bot reads the refusal as the lock API failing and takes its on-chain burn-check fallback.
        thirdPartyFence = fenceThirdPartyHttp((await import('axios')).default);
        exitEngine = await import('../../src/exit/exitEngine.ts');
        dbMod = await import('../../src/infra/db/index.ts');
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        chainRegistry = await import('../../src/chain/index.ts');
        bot = await loadBotModules();
        detector = await import('../../src/anti-rug/detector.ts');
        registry = await import('../../src/anti-rug/registry.ts');
        await initForTest();
        // A separate read-only connection: the row is durable on disk, not only in the writer's cache.
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(DB_FILE, { readonly: true });
    }, 120_000);

    afterAll(async () => {
        // 25-REVIEW IN-70: the test body stops interval mining; if an assertion failed before that, stop it here so it
        // does not run on into the next fork file.
        try {
            await provider.send('evm_setIntervalMining', [0]);
        } catch {
            /* best-effort */
        }
        thirdPartyFence?.remove();
        try {
            readDb?.close();
        } catch {
            /* best-effort */
        }
        vi.unstubAllEnvs();
        try {
            fs.rmSync(TMP_DIR, { recursive: true, force: true });
        } catch {
            /* best-effort */
        }
    });

    function db(): BetterSqlite3.Database {
        return must(readDb, 'the read-only database connection');
    }

    /**
     * Read the exit_state row through the separate read-only connection (durable proof), with the failed-held columns
     * (exit_status / exit_failure_count, plan 21.2-03) so Test 3 can assert the marker survives the restart on disk.
     */
    function readExitStateRow(tradeId: number): PersistedExitState | undefined {
        return db().prepare<[number], PersistedExitState>('SELECT * FROM exit_state WHERE trade_id = ?').get(tradeId);
    }

    /** The bot's eth chain on the fork (helpers/forkChain.ts): public sends, anti-rug in dry run, no allowlist. */
    function forkCtx(): ChainContext {
        return forkEthContext(forkEthChain(chainRegistry), provider, wallet, silentLogger());
    }

    /** Pin the fork to a block, set the base fee, fund the wallet. */
    async function pinAndFund(block: number, label: string): Promise<void> {
        await pinFork(provider, block, label);
        await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
        await provider.send('evm_mine', []);
        await provider.send('hardhat_setBalance', [wallet.address, ethers.toQuantity(ethers.parseEther('1000000'))]);
    }

    // =====================================================================
    // TEST 1 (PRIMARY, deterministic) — the EXIT-LIVE-02 persistence contract.
    //
    // Establishes NON-DEFAULT exit_state through the engine's OWN serialize + persist call (serializeExitState +
    // upsertExitState, the write the poll loop makes), snapshots the durable row, simulates the restart at the module
    // level (register an interval to model a live monitor, then clearAllTimersForToken to drop it: process death,
    // in-memory state gone, DB row survives), reloads via resumeExitMonitor (getExitState -> deserializeExitState), and
    // asserts the strategy-state columns are IDENTICAL pre/post. The seeded state carries the stored probe and
    // decimals like every HEAD write path (a7623c1b, AUD-EXIT-015, D-30); without them resume re-baselines the row.
    // =====================================================================
    it('reloads identical high_water_mark / trailing_activated / partial_tiers_completed after a module-level restart', async () => {
        // A real `trades` row so exit_state.trade_id satisfies its FK. amount_in is the wei of 0.05 ETH (plan 24-09
        // Task 8, D-21); status 'sold' so this row is a CLOSED position for the risk gate and the restart scans.
        const token = '0x' + 'ab'.repeat(20); // deterministic non-pool token address
        const tradeId = Number(
            dbMod.insertTrade.run({
                token: token.toLowerCase(),
                chain: 'eth',
                action: 'buy',
                txHash: '0x' + 'cd'.repeat(32),
                block: 1,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: ethers.parseEther('0.05').toString(),
                amountOut: null,
                gasCost: '0',
                priceAtAction: null,
                status: 'sold',
                poolType: 'v2',
                feeTier: null,
                dexName: 'uniswap-v2',
            }).lastInsertRowid,
        );

        // NON-DEFAULT strategy state through the engine's own types: HWM above 2x entry, trailing ARMED, tier 0
        // COMPLETED, real volatility samples, and the probe and decimals startExitMonitor stores.
        const entryPrice = 1_000_000;
        const tracker = new exitEngine.VolatilityTracker();
        for (const p of [1_000_000, 1_400_000, 1_900_000, 2_100_000, 2_050_000]) tracker.addSample(p);
        const originalTokenAmount = 1_000_000_000_000_000_000_000n;
        const preState = {
            tradeId,
            entryPrice,
            highWaterMark: 2_100_000,
            trailingActivated: true,
            completedTierIndices: new Set<number>([0]),
            originalTokenAmount,
            urgencyStartTs: Date.now() - 60_000,
            volatilityTracker: tracker,
            probeAmountRaw: exitEngine.probeAmountFor(originalTokenAmount),
            tokenDecimals: 18,
        };
        dbMod.upsertExitState.run(exitEngine.serializeExitState(preState));

        // Snapshot the DURABLE row; the snapshot is genuinely non-default.
        const pre = must(readExitStateRow(tradeId), 'the exit_state row pre-restart');
        expect(pre.trailing_activated).toBe(1);
        // Since d56adbba (AUD-EXIT-025, D-36) a completed tier is stored by target value; the legacy index list is '[]'.
        expect(exitEngine.exitConfig.partialSellTiers[0]?.multiple, 'the engine loaded the test tier').toBe(Number(PARTIAL_TIER_TARGET));
        expect(pre.partial_tiers_completed_targets).toBe(JSON.stringify([PARTIAL_TIER_TARGET]));
        expect(pre.partial_tiers_completed).toBe('[]');
        expect(pre.tiers_legacy).toBe(0);
        expect(must(pre.high_water_mark, 'the stored high-water mark')).toBeGreaterThan(must(pre.entry_price, 'the stored entry price'));
        expect(pre.probe_amount_raw, 'the seeded row must store the probe, as every HEAD write path does').not.toBeNull();

        // --- RESTART (module level): register an interval as a live monitor, then drop it.
        const fakeInterval = setInterval(() => undefined, 1_000_000);
        exitManager.registerExitMonitor('eth', token, fakeInterval);
        exitManager.clearAllTimersForToken('eth', token);

        // --- RELOAD (the real reload path), then stop its fresh interval at once (a later tick on this non-pool token
        // would quote null and continue; any re-persist would write the same values).
        const ctx = forkCtx();
        await exitEngine.resumeExitMonitor(ctx, uniswapV2Dex(ctx.chain), token, null, '0.05', { kind: 'trade', tradeId });
        exitManager.clearAllTimersForToken('eth', token);

        // --- ASSERT: the columns are IDENTICAL pre/post (the DB row, not a log).
        const post = must(readExitStateRow(tradeId), 'the exit_state row post-restart');
        expect(post.high_water_mark).toBe(pre.high_water_mark);
        expect(post.trailing_activated).toBe(pre.trailing_activated);
        expect(post.partial_tiers_completed).toBe(pre.partial_tiers_completed);
        expect(post.partial_tiers_completed_targets).toBe(pre.partial_tiers_completed_targets);
        expect(post.tiers_legacy).toBe(pre.tiers_legacy);
        expect(post.volatility_samples).toBe(pre.volatility_samples);
        expect(post.entry_price).toBe(pre.entry_price);
        expect(post.original_token_amount).toBe(pre.original_token_amount);
        expect(post.probe_amount_raw).toBe(pre.probe_amount_raw);
        expect(post.token_decimals).toBe(pre.token_decimals);

        // The real reload round trip reproduces the values.
        const reloaded = exitEngine.deserializeExitState(post);
        expect(reloaded.highWaterMark).toBe(preState.highWaterMark);
        expect(reloaded.trailingActivated).toBe(preState.trailingActivated);
        expect(Array.from(reloaded.completedTierIndices)).toEqual([0]);
        expect(reloaded.tiersLegacy).toBe(false);
        expect(reloaded.extraCompletedTargets).toEqual([]);
        expect(reloaded.entryPrice).toBe(preState.entryPrice);
        expect(reloaded.probeAmountRaw).toBe(preState.probeAmountRaw);
    }, 60_000);

    // =====================================================================
    // TEST 2 (higher fidelity) — state ESTABLISHED BY THE REAL POLL LOOP. A real fork buy via the REAL handler (BOBO),
    // then a whale pump of at least 2x so the engine's own poll loop advances high_water_mark and activates the
    // trailing stop, persisting every cycle; pump and HOLD so no exit fires. Then the same module-level restart and
    // resumeExitMonitor reload, asserting the strategy-state columns are identical pre/post.
    // =====================================================================
    it('reloads identical columns when state was advanced by the REAL exit-monitor poll loop', async () => {
        const fixture = validateForkFixture<LaunchFixture>(fixtureFile('realLaunches/eth-v2-partial.json'), [
            'tokenAddress',
            'pairAddress',
            'settledForkBlock',
        ]);
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress;

        // Clean fork at the settled tradeable block; interval-mine so the passthrough confirmations advance.
        await pinAndFund(fixture.settledForkBlock, 'exitStatePersistence BOBO');
        await provider.send('evm_setIntervalMining', [500]);

        // Deploy the HoneypotChecker the gate calls.
        const checkerAddress = await deployArtifact(wallet, checkerArtifact, []);
        const base = forkCtx();
        const ctx: ChainContext = { ...base, chain: { ...base.chain, honeypotChecker: { ...base.chain.honeypotChecker, deployedAddress: checkerAddress } } };
        const dex = uniswapV2Dex(ctx.chain);

        // REAL handler buy (EXACT bot.ts arg order), not a manual swap.
        await bot.handleNewPairForChain(ctx, dex, token, WETH, pair);
        const buyRow = must(
            db()
                .prepare<[string], { id: number }>("SELECT id FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1")
                .get(token.toLowerCase()),
            'the buy row the REAL handler produced',
        );
        const tradeId = buyRow.id;
        // The bought balance is the monitor's original amount.
        const balance = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]);
        expect(balance, 'fork-only wallet must hold the bought token').toBeGreaterThan(0n);

        // Start the REAL exit monitor (entry price at the current, pre-pump price; the 5 s poll loop).
        await exitEngine.startExitMonitor(ctx, dex, token, null, '0.05', { kind: 'trade', tradeId }, balance);

        // Pump the pool at least 2x via a funded whale (a different actor; it does not replace the bot's buy):
        // swapETHForExactTokens takes most of the token reserve, pushing the price far past 2x.
        const whale = new ethers.Wallet(ethers.Wallet.createRandom().privateKey, provider);
        await provider.send('hardhat_setBalance', [whale.address, ethers.toQuantity(ethers.parseEther('5000000'))]);
        const [reserve0, reserve1] = await readCall(provider, pair, V2_PAIR_ABI, 'getReserves');
        const token0 = await readAddress(provider, pair, V2_PAIR_ABI, 'token0');
        const tokenReserve = token0.toLowerCase() === token.toLowerCase() ? reserve0 : reserve1;
        if (typeof tokenReserve !== 'bigint') throw new Error(`the token reserve of ${pair} is not a bigint`);
        await sendCall(
            whale,
            V2_ROUTER,
            V2_WHALE_ABI,
            'swapETHForExactTokens',
            [(tokenReserve * 70n) / 100n, [WETH, token], whale.address, await deadlineFrom(provider)],
            ethers.parseEther('1000000'),
        );

        // Let the REAL poll loop run until trailing_activated flips (bounded), reading the durable row. Pump and HOLD:
        // the trailing trigger stays below the price, so no exit fires and deletes the row.
        const deadline = Date.now() + 40_000;
        let pre = readExitStateRow(tradeId);
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 5000));
            pre = readExitStateRow(tradeId);
            if (pre && pre.trailing_activated === 1 && (pre.high_water_mark ?? 0) > (pre.entry_price ?? Infinity)) break;
        }

        // Stop the live monitor and interval mining.
        exitManager.clearAllTimersForToken('eth', token);
        await provider.send('evm_setIntervalMining', [0]);

        // The poll loop advanced the state to NON-DEFAULT. A missing row means an exit fired (a different scenario),
        // surfaced rather than passed.
        const advanced = must(pre, 'the exit_state row, still open (no exit fired) after the pump-and-hold');
        expect(must(advanced.high_water_mark, 'the high-water mark')).toBeGreaterThan(must(advanced.entry_price, 'the entry price'));
        expect(advanced.trailing_activated).toBe(1);

        // --- RESTART (module level) + RELOAD.
        const fakeInterval = setInterval(() => undefined, 1_000_000);
        exitManager.registerExitMonitor('eth', token, fakeInterval);
        exitManager.clearAllTimersForToken('eth', token);
        await exitEngine.resumeExitMonitor(ctx, dex, token, null, '0.05', { kind: 'trade', tradeId });
        exitManager.clearAllTimersForToken('eth', token);

        // --- ASSERT: the columns are IDENTICAL pre/post.
        const post = must(readExitStateRow(tradeId), 'the exit_state row post-restart');
        expect(post.high_water_mark).toBe(advanced.high_water_mark);
        expect(post.trailing_activated).toBe(advanced.trailing_activated);
        expect(post.partial_tiers_completed).toBe(advanced.partial_tiers_completed);
        // Plan 24-17 (d56adbba): completed tiers live in the target column; compare it so the check stays meaningful.
        expect(post.partial_tiers_completed_targets).toBe(advanced.partial_tiers_completed_targets);
        expect(post.volatility_samples).toBe(advanced.volatility_samples);
        expect(post.entry_price).toBe(advanced.entry_price);
    }, 120_000);

    // =====================================================================
    // TEST 3 (21.2-10 / 21.2-11 / STOP-THE-LINE-04-D / S-1 / D-PERSIST-FAILED-HELD; rewritten by 28-30, AUD-TESTI-026)
    // — a restart RESUMES an `exit_failed_held` row into monitoring and re-registers anti-rug, through the bot's own
    // resume functions, on the DEX the position was bought on and with its stored probe.
    //
    // The position is written with the engine's own statements (insertTrade, serializeExitState/upsertExitState,
    // upsertLpBaseline, markExitFailedHeld) on the BOBO token at its settled block, bought on sushiswap-v2 (the eth
    // chain's second V2 dex) for 0.2 ETH (not the 0.05 snipe amount); the wallet's BOBO balance is written into the
    // token's storage (forkKit seedTokenBalance) so the resume finds the position held. After the module-level death,
    // resumeMultiChainMonitoring and resumeAntiRugMonitoring run as the bot's restart runs them.
    // =====================================================================
    it('a restart resumes an exit_failed_held row into monitoring and anti-rug, on its own dex with its stored probe', async () => {
        const fixture = validateForkFixture<LaunchFixture>(fixtureFile('realLaunches/eth-v2-partial.json'), [
            'tokenAddress',
            'pairAddress',
            'settledForkBlock',
        ]);
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress;
        await pinAndFund(fixture.settledForkBlock, 'exitStatePersistence BOBO failed-held');
        const ctx = forkCtx();
        const sushi = must(
            ctx.chain.dexes.find((d): d is DexConfigV2 => d.dexType === 'v2' && d.name === 'sushiswap-v2'),
            'the sushiswap-v2 dex of the eth chain',
        );
        expect(ctx.chain.dexes.find((d) => d.dexType === 'v2')?.name, 'sushiswap-v2 is not the first V2 dex').not.toBe(sushi.name);

        // --- STEP A: the position through the engine's own write statements.
        const buyAmountWei = ethers.parseEther('0.2');
        expect(buyAmountWei).not.toBe(ethers.parseEther(ctx.chain.snipeAmount));
        const tradeId = Number(
            dbMod.insertTrade.run({
                token: token.toLowerCase(),
                chain: 'eth',
                action: 'buy',
                txHash: '0x' + 'ef'.repeat(32),
                block: fixture.settledForkBlock,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: buyAmountWei.toString(),
                amountOut: null,
                gasCost: '0',
                priceAtAction: null,
                status: 'pending',
                poolType: 'v2',
                feeTier: null,
                dexName: sushi.name,
            }).lastInsertRowid,
        );
        const tracker = new exitEngine.VolatilityTracker();
        for (const p of [1_000_000, 1_300_000, 1_500_000]) tracker.addSample(p);
        // 25-REVIEW WR-71: the HEAD row shape, with the probe and decimals every HEAD write path stores.
        const originalTokenAmount = 1_000_000_000_000_000_000_000n;
        const storedProbe = exitEngine.probeAmountFor(originalTokenAmount);
        dbMod.upsertExitState.run(
            exitEngine.serializeExitState({
                tradeId,
                entryPrice: 1_000_000,
                highWaterMark: 1_500_000,
                trailingActivated: true,
                completedTierIndices: new Set<number>(),
                originalTokenAmount,
                urgencyStartTs: Date.now() - 30_000,
                volatilityTracker: tracker,
                probeAmountRaw: storedProbe,
                tokenDecimals: 18,
            }),
        );
        // The lp_baseline row the anti-rug resume selects (its scan joins it) and registers against.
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
            snapshotBlock: fixture.settledForkBlock,
            snapshotTs: Math.floor(Date.now() / 1000),
        });
        // The wallet holds the position (the resume's balance check is the source of truth).
        await seedTokenBalance(provider, token, wallet.address, originalTokenAmount);

        // --- STEP B: the failed-held catch OUTCOME on disk (markExitFailedHeld: exit_status 'exit_failed_held', the
        // failure count bumped; since plan 24-09, D-23, the buy row stays 'pending').
        dbMod.markExitFailedHeld.run(tradeId);
        const persisted = must(readExitStateRow(tradeId), 'the exit_state row of a failed-held exit (NOT deleted)');
        expect(persisted.exit_status).toBe('exit_failed_held');
        expect(persisted.exit_failure_count).toBeGreaterThanOrEqual(1);

        // --- STEP C: RESTART (module level): drop the monitor timers and the anti-rug registry (process death).
        exitManager.clearAllTimersForToken('eth', token);
        detector._resetRegistryForTesting();
        expect(exitManager.hasExitMonitorTimer('eth', token), 'post-death: the poll timer must be gone').toBe(false);
        expect(
            registry.getRegisteredPositions('eth').some((p) => p.tradeId === tradeId),
            'post-death: anti-rug must be unregistered',
        ).toBe(false);

        // --- STEP D.1: the PRODUCTION restart scans select the failed-held row (S-1 fixed, 21.2-11).
        expect(
            dbMod.getResumeExitMonitorTrades.all().some((r) => field(r, 'id') === tradeId && field(r, 'is_failed_held') === 1),
            'STOP-THE-LINE-04-D (S-1 fixed): the resumeMultiChainMonitoring scan MUST re-enter the exit_failed_held row',
        ).toBe(true);
        expect(
            dbMod.getResumeAntiRugTrades.all().some((r) => field(r, 'id') === tradeId && field(r, 'is_failed_held') === 1),
            'STOP-THE-LINE-04-D (S-1 fixed): the resumeAntiRugMonitoring scan MUST re-enter the exit_failed_held row',
        ).toBe(true);

        // --- STEP D.2: the bot's own restart resume, as the boot runs it.
        provider.calls.length = 0;
        await bot.resumeMultiChainMonitoring([ctx]);
        await bot.resumeAntiRugMonitoring([ctx]);

        // The monitor is re-armed and anti-rug re-registered, both on the position's own dex.
        expect(exitManager.hasExitMonitorTimer('eth', token), 'resume MUST re-arm the routine poll timer for the exit_failed_held position').toBe(true);
        const registered = must(
            registry.getRegisteredPositions('eth').find((p) => p.tradeId === tradeId),
            'the anti-rug registration of the exit_failed_held position after the resume',
        );
        expect(registered.dex.name, 'anti-rug resumes on the dex the position was bought on').toBe(sushi.name);
        // The monitor's first poll quotes through the sushiswap router for the stored probe (not the first V2 dex, not
        // an amount from the snipe amount).
        const quote = await waitFor(
            'the resumed monitor quoting through the sushiswap-v2 router',
            () => {
                for (const c of provider.calls) {
                    if (c.to !== sushi.routerAddress.toLowerCase()) continue;
                    const parsed = ROUTER_QUOTE.parseTransaction({ data: c.data });
                    if (parsed?.name !== 'getAmountsOut') continue;
                    const amountIn: unknown = parsed.args[0];
                    const route: unknown = parsed.args[1];
                    if (Array.isArray(route) && String(route[0]).toLowerCase() === token.toLowerCase()) return { amountIn };
                }
                return undefined;
            },
            30_000,
            500,
        );
        expect(quote.amountIn, 'the monitor quotes the stored probe').toBe(storedProbe);

        // The failed-held marker and failure count survived the restart on disk, and the strategy state too (the
        // production resume, not the legacy re-baseline).
        const postResume = must(readExitStateRow(tradeId), 'the exit_state row after the restart-resume');
        expect(postResume.exit_status).toBe('exit_failed_held');
        expect(postResume.exit_failure_count).toBe(persisted.exit_failure_count);
        expect(postResume.probe_amount_raw, 'resume took the HEAD-shape path (probe kept)').toBe(storedProbe.toString());
        expect(must(postResume.high_water_mark, 'the high-water mark'), 'the high-water mark survives a failed-held resume').toBeGreaterThanOrEqual(1_500_000);
        expect(postResume.trailing_activated, 'trailing stays activated across a failed-held resume').toBe(1);

        // --- CLEANUP: stop every armed timer and the anti-rug registry (its HTTP poller included) so nothing leaks into
        // the next fork file (shared node).
        exitManager.clearAllTimers();
        detector._resetRegistryForTesting();
    }, 180_000);
});
