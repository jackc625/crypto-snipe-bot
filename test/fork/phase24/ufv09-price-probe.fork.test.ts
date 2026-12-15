// test/fork/phase24/ufv09-price-probe.fork.test.ts
// Phase 24 plan 24-04 Task 5 — UFV-09 (finding AUD-EXIT-003 sub-claims 2 and 3, ruling D-30, premise check D-49).
//
// The question (.planning/audit/inputs/unrun-fork-verifications.json, UFV-09): on real tokens and pools,
// how far does the fixed-probe output ratio drift from the real price ratio? Today the exit monitor's
// price probe (src/exitEngine.ts queryPrice) quotes `buyAmountWei` — the ETH snipe amount in wei,
// 0.01 ETH = 10^16 on ETH — as a RAW TOKEN amount (V2 getAmountsOut(probe, [token, WETH]); V3 QuoterV2
// token -> WETH), and compares output ratios against the entry. D-30 replaces it with a decimals-aware
// probe; its premise is that today's probe drifts from the real price (decimals matter).
//
// For every realLaunches fixture (LADYS and BOBO on V2, PEPE on V3) at its settledForkBlock:
//   - V2: a position is bought with half the pair's WETH reserve (so the test holds enough tokens to
//     move the price), then from that baseline the token is sold into the pair to drop its WETH price
//     about 25 % and 50 %; the real price is reserveWETH / reserveToken.
//   - V3: tokens are taken by impersonation from the token's V2 pair (else from the V3 pool's own
//     balance, else written into the wallet's balance slot; none moves the V3 price; tokenSource
//     records which), then sold into the V3 pool with a sqrtPriceLimitX96 at exactly 75 % and 50 % of the baseline price;
//     the real price comes from slot0.
// For each drop it records the probe output before and after, probeRatio = after / before, the real
// price ratio, their drift and the token's decimals. Asserts only that each scenario ran and recorded.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import {
    WETH,
    V2_FACTORY,
    V2_ROUTER,
    V2_PAIR_RW_ABI,
    V3_POOL_RW_ABI,
    V3_SWAP_ROUTER02,
    V3_ROUTER02_ABI,
    ERC20_RW_ABI,
    ETH_SNIPE_AMOUNT_WEI,
    localForkProvider,
    forkWallet,
    prepareFork,
    fixtureFile,
    v2Buy,
    v2Sell,
    v2QuoteSell,
    v3QuoteExactIn,
    v3TokenPriceInWeth,
    v3TargetSqrtPrice,
    approveMax,
    impersonate,
    stopImpersonating,
    seedTokenBalance,
    safeReason,
    sendAndWait,
    evmSnapshot,
    evmRevert,
} from './forkKit.ts';

const PROBE = ETH_SNIPE_AMOUNT_WEI; // today's probe: the snipe amount's wei used as raw token units
const DROPS = [0.75, 0.5];

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;

beforeAll(() => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
});

afterAll(() => {
    provider.destroy();
});

interface Launch {
    tokenAddress: string;
    tokenSymbol: string;
    pairAddress?: string | null;
    poolAddress?: string | null;
    feeTier?: number | null;
    settledForkBlock: number;
}

async function decimalsOf(token: string): Promise<number> {
    return Number(await new ethers.Contract(token, ERC20_RW_ABI, provider).getFunction('decimals')());
}

async function v2Price(pair: string, token: string): Promise<number> {
    const p = new ethers.Contract(pair, V2_PAIR_RW_ABI, provider);
    const [r0, r1] = (await p.getFunction('getReserves')()) as [bigint, bigint, bigint];
    const t0 = String(await p.getFunction('token0')());
    const [rToken, rWeth] = t0.toLowerCase() === token.toLowerCase() ? [r0, r1] : [r1, r0];
    return Number(rWeth) / Number(rToken);
}

async function v2WethReserve(pair: string): Promise<bigint> {
    const p = new ethers.Contract(pair, V2_PAIR_RW_ABI, provider);
    const [r0, r1] = (await p.getFunction('getReserves')()) as [bigint, bigint, bigint];
    const t0 = String(await p.getFunction('token0')());
    return t0.toLowerCase() === WETH.toLowerCase() ? r0 : r1;
}

async function v2TokenReserve(pair: string, token: string): Promise<bigint> {
    const p = new ethers.Contract(pair, V2_PAIR_RW_ABI, provider);
    const [r0, r1] = (await p.getFunction('getReserves')()) as [bigint, bigint, bigint];
    const t0 = String(await p.getFunction('token0')());
    return t0.toLowerCase() === token.toLowerCase() ? r0 : r1;
}

function ratioRow(drop: number, probeBefore: bigint | null, probeAfter: bigint | null, priceBefore: number, priceAfter: number) {
    const probeRatio = probeBefore && probeAfter !== null && probeBefore > 0n ? Number(probeAfter) / Number(probeBefore) : null;
    const realRatio = priceAfter / priceBefore;
    return {
        targetRatio: drop,
        probeBefore,
        probeAfter,
        probeRatio: probeRatio === null ? null : Number(probeRatio.toFixed(6)),
        realRatio: Number(realRatio.toFixed(6)),
        drift: probeRatio === null ? null : Number((probeRatio - realRatio).toFixed(6)),
    };
}

async function v2Case(ctx: Parameters<typeof recordForkResult>[0], f: Launch): Promise<void> {
    const pair = f.pairAddress as string;
    const forkBlock = await pinFork(provider, f.settledForkBlock, `UFV-09 ${f.tokenSymbol}`);
    await prepareFork(provider, wallet, ethers.parseEther('100000'));
    const decimals = await decimalsOf(f.tokenAddress);
    const wethReserve = await v2WethReserve(pair);
    const held = await v2Buy(wallet, f.tokenAddress, wethReserve / 2n, `UFV-09 ${f.tokenSymbol}`);
    await approveMax(wallet, f.tokenAddress, V2_ROUTER, `UFV-09 ${f.tokenSymbol}`);
    const priceBefore = await v2Price(pair, f.tokenAddress);
    const probeBefore = await v2QuoteSell(provider, f.tokenAddress, PROBE);
    const rows = [];
    for (const drop of DROPS) {
        const snap = await evmSnapshot(provider);
        const x = Number(await v2TokenReserve(pair, f.tokenAddress));
        // Constant product: price ~ 1 / x^2 at fixed k, so x' = x / sqrt(drop); 0.3 % of the input is the fee.
        const dx = BigInt(Math.floor((x * (1 / Math.sqrt(drop) - 1)) / 0.997));
        const amount = dx > held ? held : dx;
        const sold = await v2Sell(wallet, f.tokenAddress, amount, 0n, 'supporting');
        if (sold.reverted) throw new Error(`UFV-09 ${f.tokenSymbol}: the scripted price drop (sell) reverted: ${sold.reason ?? 'status 0'}`);
        const priceAfter = await v2Price(pair, f.tokenAddress);
        const probeAfter = await v2QuoteSell(provider, f.tokenAddress, PROBE);
        rows.push({ ...ratioRow(drop, probeBefore, probeAfter, priceBefore, priceAfter), soldAll: amount === held });
        await evmRevert(provider, snap);
    }
    recordForkResult(ctx, {
        id: 'UFV-09',
        forkBlock,
        result: { token: f.tokenSymbol, dex: 'v2', decimals, probeRaw: PROBE, held, priceBeforeWethPerRaw: priceBefore, drops: rows },
        detail: 'V2: baseline after a buy of half the WETH reserve; scripted drops by selling into the pair',
    });
}

async function v3Case(ctx: Parameters<typeof recordForkResult>[0], f: Launch): Promise<void> {
    const pool = f.poolAddress as string;
    const fee = f.feeTier as number;
    const forkBlock = await pinFork(provider, f.settledForkBlock, `UFV-09 ${f.tokenSymbol}`);
    await prepareFork(provider, wallet);
    const decimals = await decimalsOf(f.tokenAddress);
    const pc = new ethers.Contract(pool, V3_POOL_RW_ABI, provider);
    const tokenIsToken0 = String(await pc.getFunction('token0')()).toLowerCase() === f.tokenAddress.toLowerCase();
    const tok = new ethers.Contract(f.tokenAddress, ERC20_RW_ABI, provider);
    // Tokens without trading the V3 pool, by impersonation. Sources in order: the token's V2 pair, then
    // the V3 pool's own token balance. Neither moves the V3 price (it comes from slot0 and the pool's
    // liquidity, and a later swap's payment check compares the pool's balance before and after that
    // swap only). The second source exists because a launch token may refuse a transfer out of its V2
    // pair (a holding limit on transfers from the pair, as PEPE's contract can set); added by the 24-04
    // repair route after reading this setup, before any run reached it. The third source writes the
    // wallet's balance into the token's balance mapping (seedTokenBalance, the storage probe
    // test/fork/realLaunchReplay.fork.test.ts uses on PEPE): no transfer runs and the pool is not
    // touched. Added by the 24-04 repair route after the operator's second run, where both
    // impersonated transfers reverted for PEPE. tokenSource records which ran; tokenSourceFailures
    // the reason of each source tried before it. The node's own reason for both, recorded once
    // safeReason was repaired, was its fee check ("Transaction maxFeePerGas (...) is too low for the
    // next block, which has a baseFeePerGas of 30511832792"): the send had left its fee for the node to
    // fill in. impersonate() now gives a send with no fee fields one from the pinned state (forkKit
    // replayFeeFields on nextBlockBaseFee; 24-04 repair route, third round), so the two transfers now
    // run and the sources are tried on their own merits.
    const factory = new ethers.Contract(V2_FACTORY, ['function getPair(address, address) view returns (address)'], provider);
    const v2Pair = String(await factory.getFunction('getPair')(f.tokenAddress, WETH));
    const poolTokens = (await tok.getFunction('balanceOf')(pool)) as bigint;
    const pairTokens = v2Pair === ethers.ZeroAddress ? 0n : ((await tok.getFunction('balanceOf')(v2Pair)) as bigint);
    const sources: { name: 'v2-pair' | 'v3-pool'; from: string; amount: bigint }[] = [];
    const seedAmount = poolTokens * 2n;
    if (pairTokens > 0n) sources.push({ name: 'v2-pair', from: v2Pair, amount: poolTokens * 2n < pairTokens ? poolTokens * 2n : pairTokens / 2n });
    sources.push({ name: 'v3-pool', from: pool, amount: poolTokens / 2n });
    let tokenSource: 'v2-pair' | 'v3-pool' | 'storage-seed' | null = null;
    const tokenSourceFailures: string[] = [];
    for (const src of sources) {
        const holder = await impersonate(provider, src.from);
        const t = await sendAndWait(
            () =>
                new ethers.Contract(f.tokenAddress, ERC20_RW_ABI, holder).getFunction('transfer')(
                    wallet.address,
                    src.amount,
                ) as Promise<ethers.TransactionResponse>,
        );
        await stopImpersonating(provider, src.from);
        if (!t.reverted) {
            tokenSource = src.name;
            break;
        }
        tokenSourceFailures.push(`${src.name}: ${t.reason ?? 'status 0'}`);
    }
    if (tokenSource === null) {
        try {
            if (seedAmount <= 0n) throw new Error('the V3 pool holds no token to size the seed from');
            await seedTokenBalance(provider, f.tokenAddress, wallet.address, seedAmount);
            tokenSource = 'storage-seed';
        } catch (err) {
            tokenSourceFailures.push(`storage-seed: ${safeReason(err)}`);
        }
    }
    if (tokenSource === null) throw new Error(`UFV-09 ${f.tokenSymbol}: taking tokens reverted from every source (${tokenSourceFailures.join('; ')})`);
    await approveMax(wallet, f.tokenAddress, V3_SWAP_ROUTER02, `UFV-09 ${f.tokenSymbol}`);
    const slot0 = (await pc.getFunction('slot0')()) as [bigint, bigint];
    const sqrtBefore = slot0[0];
    const priceBefore = v3TokenPriceInWeth(sqrtBefore, tokenIsToken0);
    const probeBefore = await v3QuoteExactIn(provider, f.tokenAddress, WETH, fee, PROBE);
    const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
    const held = (await tok.getFunction('balanceOf')(wallet.address)) as bigint;
    const rows = [];
    for (const drop of DROPS) {
        const snap = await evmSnapshot(provider);
        const limit = v3TargetSqrtPrice(sqrtBefore, tokenIsToken0, drop);
        const s = await sendAndWait(
            () =>
                router.getFunction('exactInputSingle')(
                    { tokenIn: f.tokenAddress, tokenOut: WETH, fee, recipient: wallet.address, amountIn: held, amountOutMinimum: 0n, sqrtPriceLimitX96: limit },
                    { gasLimit: 5_000_000n },
                ) as Promise<ethers.TransactionResponse>,
        );
        if (s.reverted) throw new Error(`UFV-09 ${f.tokenSymbol}: the scripted V3 price drop reverted: ${s.reason ?? 'status 0'}`);
        const after = (await pc.getFunction('slot0')()) as [bigint, bigint];
        const priceAfter = v3TokenPriceInWeth(after[0], tokenIsToken0);
        const probeAfter = await v3QuoteExactIn(provider, f.tokenAddress, WETH, fee, PROBE);
        rows.push({ ...ratioRow(drop, probeBefore, probeAfter, priceBefore, priceAfter), reachedLimit: after[0] === limit });
        await evmRevert(provider, snap);
    }
    recordForkResult(ctx, {
        id: 'UFV-09',
        forkBlock,
        result: {
            token: f.tokenSymbol,
            dex: 'v3',
            fee,
            decimals,
            probeRaw: PROBE,
            tokenSource,
            tokenSourceFailures,
            priceBeforeWethPerRaw: priceBefore,
            drops: rows,
        },
        detail: 'V3: tokens taken by impersonation (tokenSource: the V2 pair, else the V3 pool balance); scripted drops by selling into the pool to a sqrtPriceLimitX96',
    });
}

describe('UFV-09: fixed-probe ratio vs real price ratio on real tokens (AUD-EXIT-003, D-30)', () => {
    for (const name of ['eth-v2-tp.json', 'eth-v2-partial.json']) {
        it(`V2 ${name}: probe drift after scripted 25 % and 50 % drops`, { timeout: 600_000 }, async (ctx) => {
            const f = validateForkFixture<Launch>(fixtureFile(`realLaunches/${name}`), ['tokenAddress', 'pairAddress', 'settledForkBlock']);
            await v2Case(ctx, f);
            expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-09')).toBe(true);
        });
    }

    it('V3 eth-v3-trailing.json: probe drift after scripted 25 % and 50 % drops', { timeout: 600_000 }, async (ctx) => {
        const f = validateForkFixture<Launch>(fixtureFile('realLaunches/eth-v3-trailing.json'), ['tokenAddress', 'poolAddress', 'feeTier', 'settledForkBlock']);
        await v3Case(ctx, f);
        expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-09')).toBe(true);
    });
});
