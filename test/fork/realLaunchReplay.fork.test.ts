// test/fork/realLaunchReplay.fork.test.ts
// Phase 21 / Plan 21-03 / EXIT-LIVE-09 — replay real ETH launches against the REAL bot handler (validation -> buy
// -> exit-monitor -> sell lifecycle); the exit path asserted per fixture by Phase 28 plan 28-30 (AUD-TESTI-019).
//
// Per fixture in fixtures/realLaunches/*.json the test pins the fork at the fixture's settledForkBlock (a block about
// 2000 after the launch, where the pool is deep and the LP burned; at the launch moment the bot's gates rightly
// block), deploys the HoneypotChecker the gate calls, and drives the real handleNewPairForChain (V2) or
// handleNewV3PoolForChain (V3) with the exact bot.ts argument order. A third-party whale then moves the price (never
// the bot's buy) so the engine's own poll loop takes the exit the fixture names, and the test asserts that exit:
//   partial-sell  (LADYS, V2): a whale buy pushes the price past 2x; the 2x:50 tier writes a partial_sell row with
//                 its amount_out.
//   trailing-stop (BOBO, V2): the same pump (the partial_sell row, the trailing stop armed at 2x), then the whale
//                 sells its tokens back, the price falls far below the high-water mark, and the full sell runs with
//                 reason trailing-stop (a sell row with its amount_out).
//   stop-loss     (PEPE, V3): a whale with seeded tokens sells into the pool, the price falls past the 30 % stop
//                 (STOP_LOSS_PCT=30), and the full sell runs with reason stop-loss.
// The reason is read from the engine's exit.full.executed op through a real pino logger that records its lines
// (helpers/forkChain.ts recordingLogger); the sell rows are read from the database (D-OP-DB-TRUTH). Before 28-30 the
// file set STOP_LOSS_PERCENT, which the bot never read (fixed to STOP_LOSS_PCT by 25-REVIEW PRE-D1), and accepted any
// sell row, so no fixture's exit path was checked.
//
// Fork notes: the chain sends publicly (passthrough; a local fork has no relay); interval mining lets the
// passthrough confirmations advance; the risk settings are permissive so canSnipe passes for each fixture; every
// non-loopback axios request is refused (the safety bank's lock API fails as it did live, so the bot takes its
// on-chain burn-check fallback).
//
// Safety: requireRealMainnetGate guards before any transaction; the signer is FORK_ONLY_TEST_KEY (Hardhat account
// #0), never the prod key; the database is an isolated temp file (DB_PATH stubbed before any src/ module loads).

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type BetterSqlite3 from 'better-sqlite3';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { forkEthChain, forkEthContext, recordingLogger, uniswapV2Dex, uniswapV3Dex, type LoggedLine } from './helpers/forkChain.ts';
import { loadArtifact, deployArtifact, sendCall, readCall, readAddress, readBigint, waitFor, type Artifact } from './helpers/forkCall.ts';
import { pinFork, validateForkFixture } from './phase24/forkResults.ts';
import { seedTokenBalance, fixtureFile, deadlineFrom, ERC20_RW_ABI, WETH, V2_ROUTER } from './phase24/forkKit.ts';
import { loadBotModules, type BotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

// --- DB isolation + config, stubbed BEFORE any src/ module loads (the database, the exit config and the risk gate
// read them at init). The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'realLaunchReplay-'));
const DB_FILE = path.join(TMP_DIR, 'replay-test.db');
vi.stubEnv('DB_PATH', DB_FILE);
// One 2x tier that sells half, a 30 % fixed stop below 2x, a 15 % trailing stop from 2x.
vi.stubEnv('PARTIAL_SELL_TARGETS', '2x:50');
vi.stubEnv('STOP_LOSS_PCT', '30');
vi.stubEnv('TRAILING_STOP_PCT', '15');
// Permissive risk settings so canSnipe (before the safety bank) passes for each fixture.
vi.stubEnv('MAX_POSITION_SIZE', '1');
vi.stubEnv('MAX_OPEN_POSITIONS', '50');
vi.stubEnv('SNIPE_COOLDOWN_MS', '0');
vi.stubEnv('DAILY_LOSS_PCT', '99');
vi.stubEnv('MAX_TOTAL_EXPOSURE', '1000');

const PROVIDER_URL = 'http://127.0.0.1:8545';
// Plan 25-26: after every pin the next block's base fee is set to 10 gwei and mined, so the bot's fee read stays
// under the chain's 100 gwei ceiling (test/.env.test); the 2023 pinned blocks' own base fees can be above it.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');
// The ORIGINAL Uniswap V3 SwapRouter (its exactInputSingle struct has a deadline): the whale's mover, a different
// primitive from the bot's SwapRouter02 buy, so the bot's buy is the only thing driving the position.
const UNISWAP_V3_ROUTER = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
const HONEYPOT_CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');

const V2_PAIR_ABI = ['function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)', 'function token0() view returns (address)'];
const V2_WHALE_ABI = [
    'function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
];
const V3_WHALE_ABI = [
    'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
];

type ExitPath = 'partial-sell' | 'trailing-stop' | 'stop-loss';

interface LaunchFixture {
    slug: string;
    dexType: 'v2' | 'v3';
    tokenAddress: string;
    pairAddress: string | null;
    poolAddress: string | null;
    feeTier: number | null;
    mintBlock: number | null;
    settledForkBlock: number;
    expectedExitPath: ExitPath;
}

// Static fixture table. REMOVAL-PAIRING RULE (see README): deleting a fixture JSON MUST be paired with removing its
// entry here, or this test fails to load.
const FIXTURE_FILES = ['eth-v2-tp.json', 'eth-v2-partial.json', 'eth-v3-trailing.json'];

function loadFixture(file: string): LaunchFixture {
    return validateForkFixture<LaunchFixture>(fixtureFile(`realLaunches/${file}`), ['slug', 'dexType', 'tokenAddress', 'settledForkBlock', 'expectedExitPath']);
}

describe('realLaunches replay drives the REAL handler and takes each fixture exit path (EXIT-LIVE-09; AUD-TESTI-019)', () => {
    let provider: ethers.JsonRpcProvider;
    let wallet: ethers.Wallet;
    let thirdPartyFence: ThirdPartyHttpFence | null = null;
    let checkerArtifact: Artifact;
    // Loaded in beforeAll, after the env stubs above.
    let bot: BotModules;
    let chainRegistry: typeof import('../../src/chain/index.ts');
    let exitManager: typeof import('../../src/infra/concurrency/exitManager.ts');
    let readDb: BetterSqlite3.Database | null = null;
    /** The ops the engine logged during the current fixture. */
    const ops: LoggedLine[] = [];

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });
        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction (a tripped gate throws out of this hook, AC-29).
        await requireRealMainnetGate(provider);
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
        checkerArtifact = loadArtifact(HONEYPOT_CHECKER_ARTIFACT);
        // Plan 24-04 repair (AUD-TESTI-017's live third-party API leg): refuse every non-loopback axios request.
        thirdPartyFence = fenceThirdPartyHttp((await import('axios')).default);
        bot = await loadBotModules();
        chainRegistry = await import('../../src/chain/index.ts');
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        await initForTest();
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(DB_FILE, { readonly: true });
    }, 120_000);

    afterAll(async () => {
        // 25-REVIEW IN-70: if an assertion failed before the test stopped interval mining, stop it here so it does not
        // run on into the next fork file.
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

    /** Re-pin the fork to a block, set the base fee, fund the wallet, enable interval mining. */
    async function repinFundAndMine(forkBlock: number, label: string): Promise<void> {
        await pinFork(provider, forkBlock, label);
        await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
        await provider.send('evm_mine', []);
        await provider.send('hardhat_setBalance', [wallet.address, ethers.toQuantity(ethers.parseEther('1000000'))]);
        // Interval mining so the passthrough confirmations advance.
        await provider.send('evm_setIntervalMining', [500]);
    }

    /** A fresh whale with fork ETH (a third party, never the bot). */
    async function newWhale(): Promise<ethers.Wallet> {
        const whale = new ethers.Wallet(ethers.Wallet.createRandom().privateKey, provider);
        await provider.send('hardhat_setBalance', [whale.address, ethers.toQuantity(ethers.parseEther('5000000'))]);
        return whale;
    }

    function rowsOf(token: string, action: 'buy' | 'sell' | 'partial_sell'): { action: string; amount_out: string | null }[] {
        return must(readDb, 'the read-only database connection')
            .prepare<[string, string], { action: string; amount_out: string | null }>('SELECT action, amount_out FROM trades WHERE token = ? AND action = ?')
            .all(token.toLowerCase(), action);
    }

    /** Wait up to `ms` for a `action` row of the token with its amount_out set (D-OP-DB-TRUTH). */
    async function waitForRow(token: string, action: 'sell' | 'partial_sell', ms: number): Promise<{ action: string; amount_out: string }> {
        return waitFor(
            `a ${action} row with amount_out for ${token}`,
            () => {
                const row = rowsOf(token, action).find((r) => r.amount_out !== null);
                return row && row.amount_out !== null ? { action: row.action, amount_out: row.amount_out } : undefined;
            },
            ms,
            1000,
        );
    }

    /** The reason of the engine's exit.full.executed op for the token. */
    function fullSellReason(token: string): unknown {
        const line = must(
            ops.find((l) => l.op === 'exit.full.executed' && String(l.fields.token).toLowerCase() === token.toLowerCase()),
            `the exit.full.executed op of ${token}`,
        );
        return line.fields.reason;
    }

    /**
     * Pump the V2 pool past 2x: a whale buys about 70 % of the token reserve (swapETHForExactTokens, a different router
     * function from the handler's buy). Returns the whale and the tokens it bought.
     */
    async function pumpV2Pool(token: string, pair: string): Promise<{ whale: ethers.Wallet; bought: bigint }> {
        const whale = await newWhale();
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
        return { whale, bought: await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [whale.address]) };
    }

    /** The pump's whale sells all its tokens back into the V2 pool: the price falls far below the high-water mark. */
    async function unwindV2Pump(token: string, whale: ethers.Wallet, amount: bigint): Promise<void> {
        await sendCall(whale, token, ERC20_RW_ABI, 'approve', [V2_ROUTER, ethers.MaxUint256]);
        await sendCall(whale, V2_ROUTER, V2_WHALE_ABI, 'swapExactTokensForETHSupportingFeeOnTransferTokens', [
            amount,
            0n,
            [token, WETH],
            whale.address,
            await deadlineFrom(provider),
        ]);
    }

    /**
     * Dump the V3 pool past the 30 % stop: a whale seeded with five times the pool's token balance (forkKit
     * seedTokenBalance: free tokens, so the sale only pushes the price down) sells them through the original
     * SwapRouter.
     */
    async function dumpV3Pool(token: string, poolAddress: string, feeTier: number): Promise<void> {
        const whale = await newWhale();
        const poolTokenReserve = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [poolAddress]);
        const dumpAmount = poolTokenReserve > 0n ? poolTokenReserve * 5n : ethers.parseUnits('1000000000000', 18);
        await seedTokenBalance(provider, token, whale.address, dumpAmount * 2n);
        await sendCall(whale, token, ERC20_RW_ABI, 'approve', [UNISWAP_V3_ROUTER, ethers.MaxUint256]);
        await sendCall(whale, UNISWAP_V3_ROUTER, V3_WHALE_ABI, 'exactInputSingle', [
            {
                tokenIn: token,
                tokenOut: WETH,
                fee: feeTier,
                recipient: whale.address,
                deadline: await deadlineFrom(provider),
                amountIn: dumpAmount,
                amountOutMinimum: 0n,
                sqrtPriceLimitX96: 0n,
            },
        ]);
    }

    // -- Per-fixture replay --------------------------------------------------
    for (const file of FIXTURE_FILES) {
        const fixture = loadFixture(file);

        it(`${fixture.slug} (${fixture.dexType}, ${fixture.expectedExitPath}) drives the REAL handler and exits by ${fixture.expectedExitPath}`, async () => {
            await repinFundAndMine(fixture.settledForkBlock, `realLaunchReplay ${fixture.slug}`);
            ops.length = 0;
            const checkerAddress = await deployArtifact(wallet, checkerArtifact, []);
            const chain = forkEthChain(chainRegistry);
            const ctx = forkEthContext(
                { ...chain, honeypotChecker: { ...chain.honeypotChecker, deployedAddress: checkerAddress } },
                provider,
                wallet,
                recordingLogger((line) => {
                    if (line.op !== null) ops.push(line);
                }),
            );
            const token = fixture.tokenAddress;

            if (fixture.dexType === 'v2') {
                const pair = must(fixture.pairAddress, `${fixture.slug}: the pair address`);
                // EXACT bot.ts arg order: handleNewPairForChain(ctx, dex, token0, token1, pair).
                await bot.handleNewPairForChain(ctx, uniswapV2Dex(ctx.chain), token, WETH, pair);
                expect(rowsOf(token, 'buy').length, 'the real handler bought: a buy row').toBeGreaterThanOrEqual(1);

                const pump = await pumpV2Pool(token, pair);
                // Both V2 paths take the 2x tier first: a partial_sell row with its amount_out.
                const partial = await waitForRow(token, 'partial_sell', 80_000);
                expect(BigInt(partial.amount_out)).toBeGreaterThan(0n);

                if (fixture.expectedExitPath === 'trailing-stop') {
                    await unwindV2Pump(token, pump.whale, pump.bought);
                    const sell = await waitForRow(token, 'sell', 80_000);
                    expect(BigInt(sell.amount_out)).toBeGreaterThan(0n);
                    expect(fullSellReason(token), 'the full sell is the trailing stop').toBe('trailing-stop');
                } else if (fixture.expectedExitPath !== 'partial-sell') {
                    throw new Error(`${fixture.slug}: a V2 fixture's exit path is partial-sell or trailing-stop, not ${fixture.expectedExitPath}`);
                }
            } else {
                const pool = must(fixture.poolAddress, `${fixture.slug}: the pool address`);
                const feeTier = must(fixture.feeTier, `${fixture.slug}: the fee tier`);
                const mintBlock = must(fixture.mintBlock, `${fixture.slug}: the mint block`);
                // EXACT bot.ts arg order: handleNewV3PoolForChain(ctx, dex, token0, token1, feeTier, pool, blockNumber); the
                // historical mint block so waitForLiquidity's same-block Mint query resolves.
                await bot.handleNewV3PoolForChain(ctx, uniswapV3Dex(ctx.chain), token, WETH, feeTier, pool, mintBlock);
                expect(rowsOf(token, 'buy').length, 'the real handler bought: a buy row').toBeGreaterThanOrEqual(1);
                if (fixture.expectedExitPath !== 'stop-loss') {
                    throw new Error(`${fixture.slug}: the V3 fixture's exit path is stop-loss, not ${fixture.expectedExitPath}`);
                }

                await dumpV3Pool(token, pool, feeTier);
                const sell = await waitForRow(token, 'sell', 80_000);
                expect(BigInt(sell.amount_out)).toBeGreaterThan(0n);
                expect(fullSellReason(token), 'the full sell is the 30 % stop-loss').toBe('stop-loss');
            }

            exitManager.clearAllTimersForToken('eth', token);
            await provider.send('evm_setIntervalMining', [0]);
        }, 300_000);
    }
});
