// test/fork/phase24/ufv07-v3-thin-quote.fork.test.ts
// Phase 24 plan 24-04 Task 1 — UFV-07 (finding AUD-BUY-015, ruling D-14, premise check D-49).
//
// The question (.planning/audit/inputs/unrun-fork-verifications.json, UFV-07): on a mainnet fork, does
// QuoterV2 quoteExactInputSingle(WETH to token, amountIn = the 0.5 ETH threshold, sqrtPriceLimitX96 0)
// on a V3 pool holding far less than 0.5 ETH of in-range liquidity answer without reverting, so the
// bot's checkMinLiquidity passes? D-14's real V3 depth check rests on "it does not revert".
//
// The pools (the plan allows a better pool than eth-v3-trailing.json, documented here):
//   case 'thin-pool'  — the decisive one. At a pinned block, a REAL Uniswap V3 pool is created through
//       the real factory by the real NonfungiblePositionManager, for WETH and a fresh FakeToken, with
//       ONE position of 0.01 WETH + 0.01 token in ticks [-200, 200] at price 1:1. Its in-range
//       liquidity is therefore known to be far below 0.5 ETH, which a launched pool's state cannot
//       guarantee without reading it first. The real QuoterV2 is called for 0.5 ETH, and then a real
//       0.5 WETH exactInputSingle through SwapRouter02 shows how much input the pool actually took.
//   case 'launch-pool' — data only: the PEPE 1 % pool of eth-v3-trailing.json at its mint block
//       (17063792, the block of PoolCreated + the first Mint), with the pool's WETH and token
//       balances and in-range liquidity recorded beside the quote, so the reader can see how deep it was.
// Both answers are recorded under UFV-07 with a `case` field. The test asserts only that each scenario
// ran and recorded its answer: the answer is data for D-49, not a pass condition.
//
// Everything goes through the local Hardhat fork (127.0.0.1:8545) with the fork-only key; the pin goes
// through pinFork (forkResults.ts), which fails loud instead of skipping (AC-52).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import {
    WETH,
    WETH_RW_ABI,
    ERC20_RW_ABI,
    V3_POOL_RW_ABI,
    V3_QUOTER_V2,
    V3_QUOTER_V2_RW_ABI,
    V3_SWAP_ROUTER02,
    V3_ROUTER02_ABI,
    localForkProvider,
    forkWallet,
    prepareFork,
    deployFakeToken,
    createThinV3Pool,
    fixtureFile,
    safeReason,
} from './forkKit.ts';

/** The ETH min-liquidity threshold the quote is asked for (chainRegistry eth defaultMinLiquidityThreshold). */
const AMOUNT_IN = ethers.parseEther('0.5');
/** A settled mainnet block (PEPE fixture settledForkBlock) on which the thin pool is built. */
const THIN_POOL_BLOCK = 17065792;
const THIN_FEE = 10000;

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;

beforeAll(() => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
});

afterAll(() => {
    provider.destroy();
});

async function quote(
    token: string,
    fee: number,
): Promise<{ reverted: boolean; amountOut: bigint | null; sqrtPriceX96After: bigint | null; ticksCrossed: number | null; reason: string | null }> {
    const quoter = new ethers.Contract(V3_QUOTER_V2, V3_QUOTER_V2_RW_ABI, provider);
    try {
        const r = (await quoter
            .getFunction('quoteExactInputSingle')
            .staticCall({ tokenIn: WETH, tokenOut: token, amountIn: AMOUNT_IN, fee, sqrtPriceLimitX96: 0n })) as [bigint, bigint, bigint, bigint];
        return { reverted: false, amountOut: r[0], sqrtPriceX96After: r[1], ticksCrossed: Number(r[2]), reason: null };
    } catch (err) {
        return { reverted: true, amountOut: null, sqrtPriceX96After: null, ticksCrossed: null, reason: safeReason(err) };
    }
}

async function poolDepth(pool: string, token: string): Promise<{ poolWethWei: bigint; poolTokenWei: bigint; inRangeLiquidity: bigint }> {
    const weth = new ethers.Contract(WETH, ERC20_RW_ABI, provider);
    const tok = new ethers.Contract(token, ERC20_RW_ABI, provider);
    const p = new ethers.Contract(pool, V3_POOL_RW_ABI, provider);
    return {
        poolWethWei: (await weth.getFunction('balanceOf')(pool)) as bigint,
        poolTokenWei: (await tok.getFunction('balanceOf')(pool)) as bigint,
        inRangeLiquidity: (await p.getFunction('liquidity')()) as bigint,
    };
}

describe('UFV-07: QuoterV2 on a V3 pool far thinner than the 0.5 ETH quote (AUD-BUY-015, D-14)', () => {
    it('thin-pool: a real V3 pool holding 0.01 WETH in range, quoted for 0.5 ETH', async (ctx) => {
        const forkBlock = await pinFork(provider, THIN_POOL_BLOCK, 'UFV-07 thin-pool');
        await prepareFork(provider, wallet);

        const token = await deployFakeToken(wallet, 'UFV07', ethers.parseEther('1000000'));
        const tokenAddress = await token.getAddress();
        const built = await createThinV3Pool(wallet, tokenAddress, THIN_FEE, -200, 200, ethers.parseEther('0.01'), ethers.parseEther('0.01'));
        const depth = await poolDepth(built.pool, tokenAddress);
        // Setup fact (a test defect, never an answer, if it fails): the pool really is far thinner than 0.5 ETH.
        expect(depth.poolWethWei <= ethers.parseEther('0.01'), 'UFV-07 setup: the thin pool holds at most 0.01 WETH').toBe(true);

        const q = await quote(tokenAddress, THIN_FEE);

        // How much of 0.5 WETH the pool really takes: a real exactInputSingle through SwapRouter02.
        const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
        await ((await weth.getFunction('deposit')({ value: AMOUNT_IN })) as ethers.ContractTransactionResponse).wait();
        await ((await weth.getFunction('approve')(V3_SWAP_ROUTER02, AMOUNT_IN)) as ethers.ContractTransactionResponse).wait();
        const before = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;
        const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
        await (
            (await router.getFunction('exactInputSingle')({
                tokenIn: WETH,
                tokenOut: tokenAddress,
                fee: THIN_FEE,
                recipient: wallet.address,
                amountIn: AMOUNT_IN,
                amountOutMinimum: 0n,
                sqrtPriceLimitX96: 0n,
            })) as ethers.ContractTransactionResponse
        ).wait();
        const after = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;

        recordForkResult(ctx, {
            id: 'UFV-07',
            forkBlock,
            result: {
                case: 'thin-pool',
                reverted: q.reverted,
                amountOut: q.amountOut,
                sqrtPriceX96After: q.sqrtPriceX96After,
                ticksCrossed: q.ticksCrossed,
                revertReason: q.reason,
                amountInAsked: AMOUNT_IN,
                amountInConsumedHint: before - after,
                poolWethWei: depth.poolWethWei,
                poolTokenWei: depth.poolTokenWei,
                inRangeLiquidity: depth.inRangeLiquidity,
                fee: THIN_FEE,
            },
            detail: 'real V3 pool created on the fork (one 0.01 WETH + 0.01 token position, ticks -200..200); amountInConsumedHint = WETH a real 0.5 WETH exactInputSingle took',
        });
        expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-07')).toBe(true);
    });

    it('launch-pool: the PEPE 1 % pool at its mint block, quoted for 0.5 ETH (data only)', async (ctx) => {
        const f = validateForkFixture<{ tokenAddress: string; poolAddress: string; feeTier: number; mintBlock: number }>(
            fixtureFile('realLaunches/eth-v3-trailing.json'),
            ['tokenAddress', 'poolAddress', 'feeTier', 'mintBlock'],
        );
        const forkBlock = await pinFork(provider, f.mintBlock, 'UFV-07 launch-pool');
        await prepareFork(provider, wallet);
        const depth = await poolDepth(f.poolAddress, f.tokenAddress);
        const q = await quote(f.tokenAddress, f.feeTier);
        recordForkResult(ctx, {
            id: 'UFV-07',
            forkBlock,
            result: {
                case: 'launch-pool',
                reverted: q.reverted,
                amountOut: q.amountOut,
                sqrtPriceX96After: q.sqrtPriceX96After,
                ticksCrossed: q.ticksCrossed,
                revertReason: q.reason,
                amountInAsked: AMOUNT_IN,
                poolWethWei: depth.poolWethWei,
                poolTokenWei: depth.poolTokenWei,
                inRangeLiquidity: depth.inRangeLiquidity,
                fee: f.feeTier,
            },
            detail: 'eth-v3-trailing.json pool at its mint block; depth recorded beside the quote',
        });
        expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-07')).toBe(true);
    });
});
