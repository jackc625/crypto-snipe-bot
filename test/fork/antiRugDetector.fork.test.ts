// test/fork/antiRugDetector.fork.test.ts
// The anti-rug detector on real rugs on the Hardhat fork (Phase 19 plan 19-07; rewritten by Phase 28 plan
// 28-30, AUD-TESTI-022).
//
// Every case runs the bot's own detector on a real pair or pool: the position is registered with the real
// registerAntiRugPosition (its LP baseline read from the chain by the real snapshotLpBaseline), the chain has
// no WebSocket URL, so the detector's real HTTP poller reads the pair's or pool's logs from the fork, and the
// real evaluator reads the pair's reserves and supply, the pool's liquidity and the QuoterV2 quote through real
// ethers Contracts. No module is replaced: the logger, the notifier and the broadcaster are the bot's own (the
// notifier's Telegram post is refused by the HTTP fence below). The observable effects are the bot's own records:
// the trades rows, the circuit breaker's trigger record of a dispatched exit (getRecentTriggers), the rug event's
// status in the detector's registry, the dry-run detection rows.
//
//   - RugPull cases: the rug token (contracts/test/fixtures/contracts/RugPull.sol) is deployed by a second
//     fork-only account (the rugger), paired with WETH in a real Uniswap V2 pair or a real Uniswap V3 pool, and
//     its liquidity is pulled the way a rugger pulls it.
//       V2: the bot buys through its real deliberate buy (executeDeliberateBuy: the landed buy's row, its LP
//       baseline, the anti-rug registration), with live execute on. A removal to a wallet trips the three
//       signals and the real anti-rug exit sells the position on the fork; a removal to an allowlisted locker
//       and an LP transfer to 0xdEaD close their rug event safe (allowlisted), and nothing is sold.
//       V3: the bot's V3 buy needs the safety bank, so the tokens are bought on the bot's behalf through the
//       real SwapRouter02 and the position is written with the bot's own statements (insertTrade, then the
//       real snapshotLpBaseline and registerAntiRugPosition), in dry run. A decreaseLiquidity with its collect,
//       and a decreaseLiquidity alone (held for the grace window, then judged on the live pool), each record
//       the dry-run detection of an unsafe verdict.
//   - HORSE: the recorded mainnet rug (fixtures/rugs/eth-v2-horse.json). The fork is pinned at the block
//     before the removal, the bot's position on the HORSE pair is written and its baseline read there, the
//     real removal transaction is replayed from its sender (forkKit replayTx), and the detector's poller reads
//     the replayed logs from the block before the removal (the checkpoint the position was registered at).
//
// Run only by the operator (the fork suite, 28-56); this plan proves it statically.
//
// Safety: requireRealMainnetGate runs through prepareFork after every pin, before any transaction; the bot
// signs with FORK_ONLY_TEST_KEY and the rugger with FORK_ONLY_SECOND_KEY (the public Hardhat accounts #0 and
// #1, test/fork/helpers/realMainnetGate.ts); every non-loopback axios request is refused (thirdPartyHttpFence).

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ethers } from 'ethers';
import * as path from 'path';
import { FORK_ONLY_TEST_KEY, FORK_ONLY_SECOND_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { loadArtifact, deployArtifact, sendCall, readAddress, readBigint, waitFor, type Artifact } from './helpers/forkCall.ts';
import { pinFork, validateForkFixture } from './phase24/forkResults.ts';
import {
    localForkProvider,
    prepareFork,
    createThinV3Pool,
    deadlineFrom,
    fixtureFile,
    readRemoteTx,
    replayTx,
    ERC20_RW_ABI,
    V3_ROUTER02_ABI,
    WETH,
    V2_ROUTER,
    V2_FACTORY,
    V3_NPM,
    V3_SWAP_ROUTER02,
} from './phase24/forkKit.ts';
import { must } from '../helpers/must.ts';
import { logger } from '../../src/infra/logger.ts';
import { buildChainRegistry, type ChainConfig, type ChainContext, type DexConfigV2, type DexConfigV3 } from '../../src/chain/index.ts';
import { registerAntiRugPosition, stopAntiRugHttpPollers, _resetRegistryForTesting, _getPendingV3BurnForTesting } from '../../src/anti-rug/detector.ts';
import { getRegisteredPositions, rugEvents, type RugEventState } from '../../src/anti-rug/registry.ts';
import { snapshotLpBaseline } from '../../src/anti-rug/lpBaseline.ts';
import { _resetForTesting as resetCircuitBreakers, getRecentTriggers } from '../../src/anti-rug/circuitBreaker.ts';
import { executeDeliberateBuy } from '../../src/execution/deliberateExecute.ts';
import { clearAllTimers, clearAllTimersForToken } from '../../src/infra/concurrency/exitManager.ts';
import { insertTrade, requireDb, selectDryRunEvents, upsertChainState, type DryRunEventRow } from '../../src/infra/db/index.ts';

// The permissive risk settings every fork test uses, read when the setup file's beforeAll initialises the risk
// config. The bot's buy cooldown (30 s by default) refuses the second and third case's buy, made seconds after the
// first one's.
vi.stubEnv('MAX_POSITION_SIZE', '1');
vi.stubEnv('MAX_OPEN_POSITIONS', '50');
vi.stubEnv('SNIPE_COOLDOWN_MS', '0');
vi.stubEnv('DAILY_LOSS_PCT', '99');
vi.stubEnv('MAX_TOTAL_EXPOSURE', '1000');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const RUG_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/test/fixtures/contracts/RugPull.sol/RugPull.json');
const HORSE_FIXTURE = fixtureFile('rugs/eth-v2-horse.json');

/** The pool or pair the rugger seeds: 10 ETH against 1,000,000 tokens (V2), 10 WETH against 10 tokens (V3, 1:1 raw). */
const POOL_ETH = ethers.parseEther('10');
const V2_POOL_TOKENS = ethers.parseEther('1000000');
const V3_POOL_TOKENS = ethers.parseEther('10');
const RUGGER_SUPPLY = ethers.parseEther('2000000');
/** The bot's buy. */
const BOT_BUY_WEI = ethers.parseEther('0.05');
/** Uniswap V3 0.3 % pool, full range for its tick spacing 60. */
const V3_FEE = 3000;
const FULL_RANGE_TICK = 887220;
const MAX_UINT128 = (1n << 128n) - 1n;
/** Where a rugger's V2 removal sends the withdrawn tokens: a wallet on no allowlist. */
const RUG_WALLET = ethers.getAddress('0x5bad5bad5bad5bad5bad5bad5bad5bad5bad5bad');
const DEAD = ethers.getAddress('0x000000000000000000000000000000000000dead');
/** The base fee set after each pin (the bot refuses a send above its 100 gwei ceiling; 2023 blocks can be above it). */
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');

const MINT_ABI = ['function mint(address to, uint256 amount)'];
const V2_LIQUIDITY_ABI = [
    'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)',
    'function removeLiquidity(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) returns (uint256 amountA, uint256 amountB)',
];
const V2_FACTORY_ABI = ['function getPair(address tokenA, address tokenB) view returns (address pair)'];
const V3_NPM_REMOVE_ABI = [
    'function decreaseLiquidity(tuple(uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)',
    'function collect(tuple(uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)',
];

interface HorseFixture {
    tokenAddress: string;
    pairAddress: string;
    lpRemovalTxHash: string;
    lpRemovalBlock: number;
    forkBlockNumber: number;
    destinationOnBurn: string;
}

// ---------------------------------------------------------------------------
// State and helpers
// ---------------------------------------------------------------------------

let provider: ethers.JsonRpcProvider;
let botWallet: ethers.Wallet;
let rugger: ethers.Wallet;
let rugArtifact: Artifact;
let horse: HorseFixture;
let fence: ThirdPartyHttpFence | null = null;
/** The forks pinned so far (freshFork). */
let forksPinned = 0;

/** One field of a value read back (a detection's signal entry), or undefined. */
function field(o: unknown, key: string): unknown {
    if (typeof o !== 'object' || o === null) return undefined;
    const v: unknown = Reflect.get(o, key);
    return v;
}

/** The bot's own eth chain (test/.env.test), as the fork tests run it: public sends, the given anti-rug mode. */
function forkChain(liveExecute: boolean): ChainConfig {
    const eth = must(buildChainRegistry().get('eth'), 'the eth chain of the bot registry');
    return {
        ...eth,
        enabled: true,
        // A local fork has no relay: the send goes out directly (a test-side choice, as in every fork test).
        mevStrategy: 'passthrough',
        mevConfig: { kind: 'passthrough' },
        snipeAmount: '0.05',
        maxCapital: '100',
        // No confirm-block wait, so the verdict acts on the block it is read in.
        antiRug: { ...eth.antiRug, liveExecute, confirmBlocks: 0 },
    };
}

/** A chain context on the local fork with no WebSocket, so the detector reads through its HTTP poller. */
function forkCtx(liveExecute: boolean): ChainContext {
    return { chain: forkChain(liveExecute), httpProvider: provider, wsProvider: null, wallet: botWallet, log: logger.child({ chain: 'eth' }) };
}

function uniswapV2(chain: ChainConfig): DexConfigV2 {
    return must(
        chain.dexes.find((d): d is DexConfigV2 => d.dexType === 'v2' && d.name === 'uniswap-v2'),
        'the uniswap-v2 dex of the eth chain',
    );
}

function uniswapV3(chain: ChainConfig): DexConfigV3 {
    return must(
        chain.dexes.find((d): d is DexConfigV3 => d.dexType === 'v3' && d.name === 'uniswap-v3'),
        'the uniswap-v3 dex of the eth chain',
    );
}

/**
 * Pin the fork at the HORSE fixture's block (mainnet state with Uniswap V2 and V3), gate it, fund both
 * accounts and set the base fee. Each case starts from this state, so no case sees another's pair or pool. The
 * pin also resets the rugger's nonce, which decides the address of the token it deploys: it is moved on by one more
 * for each case, so every case has a token of its own and never finds an earlier case's rows in the test database.
 */
async function freshFork(label: string): Promise<void> {
    await pinFork(provider, horse.forkBlockNumber, label);
    await prepareFork(provider, botWallet);
    await provider.send('hardhat_setBalance', [rugger.address, ethers.toQuantity(ethers.parseEther('1000'))]);
    forksPinned += 1;
    await provider.send('hardhat_setNonce', [rugger.address, ethers.toQuantity((await provider.getTransactionCount(rugger.address)) + forksPinned)]);
    await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
    await provider.send('evm_mine', []);
}

/**
 * The detector's checkpoint (chain_state.last_seen_block, through the bot's own statement) set to the head, so
 * the poller the next registration starts reads from here (a reset fork goes back below an earlier case's head).
 */
async function checkpointAtHead(): Promise<number> {
    const head = await provider.getBlockNumber();
    upsertChainState.run('eth', head, Math.floor(Date.now() / 1000));
    return head;
}

/** The rugger deploys RugPull, mints its supply and returns the token. */
async function deployRugToken(symbol: string): Promise<string> {
    const token = await deployArtifact(rugger, rugArtifact, [`Rug ${symbol}`, symbol]);
    await sendCall(rugger, token, MINT_ABI, 'mint', [rugger.address, RUGGER_SUPPLY]);
    return token;
}

/** The rugger pairs the token with WETH in a real Uniswap V2 pair (addLiquidityETH); returns the pair. */
async function rugV2Pair(symbol: string): Promise<{ token: string; pair: string }> {
    const token = await deployRugToken(symbol);
    await sendCall(rugger, token, ERC20_RW_ABI, 'approve', [V2_ROUTER, ethers.MaxUint256]);
    await sendCall(
        rugger,
        V2_ROUTER,
        V2_LIQUIDITY_ABI,
        'addLiquidityETH',
        [token, V2_POOL_TOKENS, 0n, 0n, rugger.address, await deadlineFrom(provider)],
        POOL_ETH,
    );
    const pair = await readAddress(provider, V2_FACTORY, V2_FACTORY_ABI, 'getPair', [token, WETH]);
    if (pair === ethers.ZeroAddress) throw new Error(`no V2 pair for ${token} after addLiquidityETH`);
    return { token, pair };
}

/** The bot's real deliberate buy of the token (live execute on); returns its buy row's id. */
async function botBuysV2(token: string): Promise<{ ctx: ChainContext; buyId: number; held: bigint }> {
    // Interval mining, so the confirmations the buy and the sell wait for advance.
    await provider.send('evm_setIntervalMining', [500]);
    const ctx = forkCtx(true);
    const hash = must(await executeDeliberateBuy(ctx, token, BOT_BUY_WEI, uniswapV2(ctx.chain)), 'the hash of the landed deliberate buy');
    const row = must(
        requireDb().prepare<[string], { id: number }>(`SELECT id FROM trades WHERE tx_hash = ? AND action = 'buy'`).get(hash),
        `the buy row of ${hash}`,
    );
    // Only the detector acts on the pull: the routine exit poll the buy armed is stopped.
    clearAllTimersForToken('eth', token);
    expect(getRegisteredPositions('eth').some((p) => p.tradeId === row.id)).toBe(true);
    const held = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [botWallet.address]);
    expect(held).toBeGreaterThan(0n);
    return { ctx, buyId: row.id, held };
}

/** The rugger removes 90 % of its LP through the router, the withdrawn tokens going to `to`. */
async function pullV2To(token: string, pair: string, to: string): Promise<ethers.TransactionReceipt> {
    const lp = await readBigint(provider, pair, ERC20_RW_ABI, 'balanceOf', [rugger.address]);
    await sendCall(rugger, pair, ERC20_RW_ABI, 'approve', [V2_ROUTER, ethers.MaxUint256]);
    return sendCall(rugger, V2_ROUTER, V2_LIQUIDITY_ABI, 'removeLiquidity', [token, WETH, (lp * 9n) / 10n, 0n, 0n, to, await deadlineFrom(provider)]);
}

function sellRowOf(buyId: number): { id: number; amount_out: string | null } | undefined {
    return requireDb()
        .prepare<[number], { id: number; amount_out: string | null }>(`SELECT id, amount_out FROM trades WHERE buy_trade_id = ? AND action = 'sell'`)
        .get(buyId);
}

function detectionOf(token: string): DryRunEventRow | undefined {
    return selectDryRunEvents('eth', 50).find((r) => r.token === token.toLowerCase());
}

/** A fired signal's value in a dry-run detection row (signals_json, dryRunOutcomes.ts firedSignals). */
function signalValue(row: DryRunEventRow, name: string): unknown {
    const parsed: unknown = JSON.parse(row.signals_json);
    if (!Array.isArray(parsed)) throw new Error(`signals_json of detection ${String(row.id)} is not an array`);
    const list: unknown[] = parsed;
    const hit = list.find((s) => field(s, 'name') === name);
    if (hit === undefined) throw new Error(`detection ${String(row.id)} has no ${name} signal (${row.signals_json})`);
    return field(hit, 'value');
}

/** The detector's rug event of a transaction, once it is closed safe (complete with no unsafe verdict). */
function closedSafeEventOf(txHash: string): RugEventState | undefined {
    for (const perPosition of rugEvents.get('eth')?.values() ?? []) {
        for (const ev of perPosition.values()) if (ev.txHash === txHash.toLowerCase() && ev.status === 'closed-safe') return ev;
    }
    return undefined;
}

/** The V3 pool with the rugger's full-range position and the bot's position on it, registered in dry run. */
async function rugV3Position(symbol: string): Promise<{ token: string; pool: string; tokenId: bigint; liquidity: bigint }> {
    const token = await deployRugToken(symbol);
    const { pool, tokenId, liquidity } = await createThinV3Pool(rugger, token, V3_FEE, -FULL_RANGE_TICK, FULL_RANGE_TICK, POOL_ETH, V3_POOL_TOKENS);
    await checkpointAtHead();
    // The buy on the bot's behalf through the real SwapRouter02 (ETH in, wrapped by the router), tokens to the bot.
    const buy = await sendCall(
        rugger,
        V3_SWAP_ROUTER02,
        V3_ROUTER02_ABI,
        'exactInputSingle',
        [{ tokenIn: WETH, tokenOut: token, fee: V3_FEE, recipient: botWallet.address, amountIn: BOT_BUY_WEI, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
        BOT_BUY_WEI,
    );
    const held = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [botWallet.address]);
    expect(held).toBeGreaterThan(0n);
    const block = must(await provider.getBlock(buy.blockNumber), `block ${String(buy.blockNumber)}`);
    const ctx = forkCtx(false);
    const dex = uniswapV3(ctx.chain);
    const tradeId = Number(
        insertTrade.run({
            token: token.toLowerCase(),
            chain: 'eth',
            action: 'buy',
            txHash: buy.hash,
            block: buy.blockNumber,
            timestamp: block.timestamp,
            amountIn: BOT_BUY_WEI.toString(),
            amountOut: held.toString(),
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v3',
            feeTier: V3_FEE,
            dexName: dex.name,
        }).lastInsertRowid,
    );
    await snapshotLpBaseline(ctx, dex, tradeId, pool, V3_FEE);
    await registerAntiRugPosition(ctx, dex, token, pool, { kind: 'trade', tradeId }, V3_FEE);
    expect(getRegisteredPositions('eth').some((p) => p.tradeId === tradeId)).toBe(true);
    return { token, pool, tokenId, liquidity };
}

async function decreaseAllLiquidity(tokenId: bigint, liquidity: bigint): Promise<void> {
    await sendCall(rugger, V3_NPM, V3_NPM_REMOVE_ABI, 'decreaseLiquidity', [
        { tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline: await deadlineFrom(provider) },
    ]);
}

/** The unsafe dry-run detection of a V3 pull with all of the pool's liquidity removed (D-42 signals). */
function expectV3UnsafeDetection(row: DryRunEventRow, token: string, pool: string): void {
    expect(row.verdict).toBe('unsafe');
    expect(row.pool).toBe(pool.toLowerCase());
    expect(signalValue(row, 'lp-removed-pct')).toBe(100);
    // V3 judges no lock (D-42): the destination is the Burn's or Collect's owner, the position manager.
    expect(signalValue(row, 'destination-v3-no-lock-check')).toBe(V3_NPM.toLowerCase());
    expect(signalValue(row, 'v3-sell-value-loss-pct')).toBeGreaterThan(50);
    expect(row.token).toBe(token.toLowerCase());
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

beforeAll(async () => {
    provider = localForkProvider();
    botWallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
    rugger = new ethers.Wallet(FORK_ONLY_SECOND_KEY, provider);
    // A missing compiled artifact or fixture fails the file (AC-28).
    rugArtifact = loadArtifact(RUG_ARTIFACT);
    horse = validateForkFixture<HorseFixture>(HORSE_FIXTURE, [
        'tokenAddress',
        'pairAddress',
        'lpRemovalTxHash',
        'lpRemovalBlock',
        'forkBlockNumber',
        'destinationOnBurn',
    ]);
    fence = fenceThirdPartyHttp((await import('axios')).default);
}, 90_000);

afterEach(async () => {
    stopAntiRugHttpPollers();
    _resetRegistryForTesting();
    resetCircuitBreakers();
    clearAllTimers();
    await provider.send('evm_setIntervalMining', [0]);
});

afterAll(() => {
    fence?.remove();
    provider.destroy();
});

// ===========================================================================

describe('anti-rug detector on real rugs on the fork (AUD-TESTI-022)', () => {
    it('V2 removal to a wallet: the three signals trip and the live anti-rug exit sells the position', async () => {
        await freshFork('antiRug V2 removal to a wallet');
        const { token, pair } = await rugV2Pair('RUGA');
        await checkpointAtHead();
        const { buyId } = await botBuysV2(token);

        await pullV2To(token, pair, RUG_WALLET);

        const sell = await waitFor('the anti-rug sell row of the position', () => sellRowOf(buyId), 180_000);
        expect(BigInt(must(sell.amount_out, 'the sell row amount_out'))).toBeGreaterThan(0n);
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [botWallet.address])).toBe(0n);
        // The sell was the detector's live exit of this pull's unsafe verdict: the circuit breaker's record of it.
        const trigger = must(
            getRecentTriggers('eth').find((t) => t.token.toLowerCase() === token.toLowerCase()),
            'the circuit breaker trigger of the anti-rug exit',
        );
        expect(trigger.outcome).toBe('exit-fired-success');
        expect(trigger.pair).toBe(pair.toLowerCase());
        expect(trigger.signals.lpRemovedPct).toBeGreaterThan(50);
        expect(trigger.signals.allowlistHit).toBe('unsafe');
        expect(trigger.signals.destination).toBe(RUG_WALLET.toLowerCase());
        expect(trigger.signals.v2ReservePctBelow).toBeGreaterThan(50);
    }, 300_000);

    it('V2 removal to an allowlisted locker: the event closes safe (allowlisted) and nothing is sold', async () => {
        await freshFork('antiRug V2 removal to a locker');
        const { token, pair } = await rugV2Pair('RUGB');
        await checkpointAtHead();
        const { ctx, buyId, held } = await botBuysV2(token);
        const locker = must(
            ctx.chain.antiRug.allowlistV2.find((e) => e.lockerName === 'Unicrypt UniLockerV2 ETH'),
            'the Unicrypt UniLockerV2 ETH entry of the eth allowlist',
        );

        const pull = await pullV2To(token, pair, locker.address);

        // The same 90 % removal that trips the three signals when it goes to a wallet: here its event closes safe.
        const ev = await waitFor('the removal event closed safe', () => closedSafeEventOf(pull.hash), 60_000);
        // Its three matched logs: the LP into the pair, the LP burn, and the Burn naming the locker.
        expect(ev.logs).toHaveLength(3);
        expect(getRecentTriggers('eth')).toEqual([]);
        expect(sellRowOf(buyId)).toBeUndefined();
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [botWallet.address])).toBe(held);
        expect(getRegisteredPositions('eth').some((p) => p.tradeId === buyId)).toBe(true);
    }, 300_000);

    it('V2 LP transfer to 0xdEaD: the event closes safe (the burn address is allowlisted) and nothing is sold', async () => {
        await freshFork('antiRug V2 LP to dead');
        const { token, pair } = await rugV2Pair('RUGC');
        await checkpointAtHead();
        const { buyId, held } = await botBuysV2(token);
        const lp = await readBigint(provider, pair, ERC20_RW_ABI, 'balanceOf', [rugger.address]);

        const transfer = await sendCall(rugger, pair, ERC20_RW_ABI, 'transfer', [DEAD, lp]);

        const ev = await waitFor('the LP transfer event closed safe', () => closedSafeEventOf(transfer.hash), 60_000);
        expect(ev.logs).toHaveLength(1);
        expect(getRecentTriggers('eth')).toEqual([]);
        expect(sellRowOf(buyId)).toBeUndefined();
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [botWallet.address])).toBe(held);
    }, 300_000);

    it('V3 decreaseLiquidity with its collect: the dry-run detection of an unsafe verdict is recorded', async () => {
        await freshFork('antiRug V3 burn and collect');
        const { token, pool, tokenId, liquidity } = await rugV3Position('RUGD');

        await decreaseAllLiquidity(tokenId, liquidity);
        await sendCall(rugger, V3_NPM, V3_NPM_REMOVE_ABI, 'collect', [
            { tokenId, recipient: rugger.address, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 },
        ]);

        const row = await waitFor('the dry-run detection of the V3 pull', () => detectionOf(token), 60_000);
        expectV3UnsafeDetection(row, token, pool);
    }, 300_000);

    it('V3 decreaseLiquidity alone: the burn is held for the grace window, then judged on the live pool as unsafe', async () => {
        await freshFork('antiRug V3 burn only');
        const { token, pool, tokenId, liquidity } = await rugV3Position('RUGE');

        await decreaseAllLiquidity(tokenId, liquidity);

        const pending = await waitFor('the held V3 burn of the pool', () => _getPendingV3BurnForTesting(pool), 60_000);
        expect(pending.poolAddress).toBe(pool.toLowerCase());
        expect(detectionOf(token)).toBeUndefined();
        // Past the grace window (V3_BURN_GRACE_BLOCKS, 5) with no collect.
        for (let i = 0; i < 6; i++) await provider.send('evm_mine', []);

        const row = await waitFor('the dry-run detection after the grace window', () => detectionOf(token), 90_000);
        expectV3UnsafeDetection(row, token, pool);
    }, 300_000);

    it('HORSE: the replayed mainnet removal is read from the fork and recorded as an unsafe dry-run detection', async () => {
        // Read the real removal at its own block, then pin the block before it.
        await pinFork(provider, horse.lpRemovalBlock, 'antiRug HORSE (read the removal)');
        const removal = await readRemoteTx(provider, horse.lpRemovalTxHash, 'antiRug HORSE');
        await pinFork(provider, horse.forkBlockNumber, 'antiRug HORSE');
        await prepareFork(provider, botWallet);

        // The bot's position on the HORSE pair, written with the bot's own statements; its baseline read here,
        // before the removal. (The bot holds no HORSE: the V2 signals read the pair, not the wallet.)
        const ctx = forkCtx(false);
        const dex = uniswapV2(ctx.chain);
        const tradeId = Number(
            insertTrade.run({
                token: horse.tokenAddress.toLowerCase(),
                chain: 'eth',
                action: 'buy',
                txHash: null,
                block: horse.forkBlockNumber,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: BOT_BUY_WEI.toString(),
                amountOut: null,
                gasCost: null,
                priceAtAction: null,
                status: 'pending',
                poolType: 'v2',
                feeTier: null,
                dexName: dex.name,
            }).lastInsertRowid,
        );
        await snapshotLpBaseline(ctx, dex, tradeId, horse.pairAddress, null);
        // The poller reads from this block on: the replay's blocks, whichever replay mode runs (a block-prefix
        // replay rewinds the fork to here first).
        await checkpointAtHead();

        const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
        await registerAntiRugPosition(ctx, dex, horse.tokenAddress, horse.pairAddress, { kind: 'trade', tradeId }, null);

        const row = await waitFor('the dry-run detection of the HORSE removal', () => detectionOf(horse.tokenAddress), 90_000);
        expect(row.verdict).toBe('unsafe');
        expect(row.pool).toBe(horse.pairAddress.toLowerCase());
        expect(row.trade_id).toBe(tradeId);
        expect(row.block).toBe(replay.receipt.blockNumber);
        expect(signalValue(row, 'lp-removed-pct')).toBeGreaterThan(99);
        expect(signalValue(row, 'destination-not-allowlisted')).toBe(horse.destinationOnBurn.toLowerCase());
        expect(signalValue(row, 'v2-reserve-pct-below')).toBeGreaterThan(99);
    }, 600_000);
});
