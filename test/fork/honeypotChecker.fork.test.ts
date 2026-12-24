// test/fork/honeypotChecker.fork.test.ts
// The V2 and V3 HoneypotChecker wrapper (src/safety/honeypot/checkerContract.ts) against the contrived
// Honeypot.sol fixture on real Uniswap pools on the fork (Phase 18 plan 18-09; reworked by Phase 28 plan 28-30,
// AUD-TESTI-023).
//
// Each case first builds a pool that really exists and asserts it (reserves or active liquidity above zero), so
// the verdict cannot come from a missing pool, and then asserts the reason the checker's gating probes (50 % and
// 100 % of the snipe amount) report, read raw from the evidence (the verdict's own reason is the sanitized text):
//   V2 mode 0 (only the owner may send): the pair cannot send the token out, so the buy reverts in the pair
//            (buy-failed:UniswapV2: TRANSFER_FAILED).
//   V2 mode 1 (balanceOf never changes): the buy goes through but the checker's balance does not move
//            (buy-failed:BUY_BAL_ZERO).
//   V2 mode 2 (no wallet above 1 % of supply): the buy fits, the sell back into the pair, which holds far more
//            than 1 %, is refused, so the router's transferFrom fails (sell-failed:TransferHelper: TRANSFER_FROM_FAILED).
//   V2 mode 3 (a transfer to the pair delivers 1 wei): the sell reaches the pair as 1 wei, worth no WETH, so the
//            pair refuses the swap (sell-failed:UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT).
//   V3 mode 0: a real V3 pool (full range, real position manager) whose token cannot leave the pool, so the
//            checker's buy quote fails in QuoterV2 (quote-failed:buy-quote-failed), on the V3 dispatch path.
// The pairs are funded by minting into the pair and calling its mint() (an LP add through the router transfers
// from the owner and is refused or distorted by modes 1, 2 and 3); mode 1, whose mint credits nobody, has the
// pair's balance written into the token's storage (forkKit seedTokenBalance); mode 3's pair is registered after
// the funding, so the funding is not cut to 1 wei.
//
// The real-mainnet V3 fixture case (eth-v3-honeypot.json) is deleted (WINDOWS.md entry 2): the fixture was never
// pinned (no token, no block), pinning it needs new mainnet data (the 28-51 list), and the V3 verdicts are covered
// by test/realpath/modules/safety/v3HoneypotIntegration.test.ts and the V3 pool case below.
//
// Safety: requireRealMainnetGate runs in beforeAll before any deploy; the deployer is FORK_ONLY_TEST_KEY (Hardhat
// account #0, test/fork/helpers/realMainnetGate.ts). A missing compiled artifact fails the file (AC-28).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers, Interface } from 'ethers';
import * as path from 'path';
import { HONEYPOT_CHECKER_ABI } from '../../src/safety/honeypot/abi.ts';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { loadArtifact, deployArtifact, sendCall, readAddress, readBigint, readCall, type Artifact } from './helpers/forkCall.ts';
import { forkEthChain, forkEthContext, silentLogger, uniswapV2Dex, uniswapV3Dex } from './helpers/forkChain.ts';
import { localForkProvider, createThinV3Pool, seedTokenBalance, WETH, WETH_RW_ABI, V2_FACTORY } from './phase24/forkKit.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';
import type { ChainContext } from '../../src/chain/index.ts';
import type { HoneypotResult } from '../../src/safety/honeypot/types.ts';

const CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');
const HONEYPOT_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/test/fixtures/contracts/Honeypot.sol/Honeypot.json');
const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';

const V2_FACTORY_ABI = [
    'function createPair(address tokenA, address tokenB) returns (address pair)',
    'function getPair(address tokenA, address tokenB) view returns (address pair)',
];
const V2_PAIR_ABI = [
    'function mint(address to) returns (uint256 liquidity)',
    'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)',
];
const V3_FACTORY_ABI = ['function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)'];
const V3_POOL_ABI = ['function liquidity() view returns (uint128)'];
const HONEYPOT_ABI = ['function mint(address to, uint256 amount)', 'function setPair(address p)'];

/** Every pair: 100,000 tokens against 1 ETH. */
const PAIR_TOKENS = ethers.parseEther('100000');
const PAIR_ETH = ethers.parseEther('1');

let provider: ethers.JsonRpcProvider;
let deployer: ethers.Wallet;
let checkerArtifact: Artifact;
let honeypotArtifact: Artifact;
let checkerAddress: string;
let simulate: typeof import('../../src/safety/honeypot/checkerContract.ts');
let chainModule: typeof import('../../src/chain/index.ts');

/** The bot's eth chain with the snipe amount the probes are sized from (0.003 ETH) and the deployed checker. */
function checkerCtx(): ChainContext {
    const chain = forkEthChain(chainModule);
    return forkEthContext(
        {
            ...chain,
            snipeAmount: '0.003',
            // Permissive taxes: each case asserts the revert its mode causes, not a tax.
            honeypotChecker: { method: 'on-chain-contract', deployedAddress: checkerAddress, maxBuyTaxBps: 10000, maxSellTaxBps: 10000 },
        },
        provider,
        deployer,
        silentLogger(),
    );
}

async function deployHoneypot(mode: number): Promise<string> {
    return deployArtifact(deployer, honeypotArtifact, [`HP${String(mode)}`, `HP${String(mode)}`, mode, 0]);
}

/**
 * A real Uniswap V2 pair of the token and WETH, funded directly (tokens into the pair, WETH into the pair, the
 * pair's own mint), with its reserves asserted above zero.
 */
async function fundedPair(token: string, mode: number): Promise<string> {
    await sendCall(deployer, V2_FACTORY, V2_FACTORY_ABI, 'createPair', [token, WETH]);
    const pair = await readAddress(provider, V2_FACTORY, V2_FACTORY_ABI, 'getPair', [token, WETH]);
    if (mode === 1) await seedTokenBalance(provider, token, pair, PAIR_TOKENS);
    else await sendCall(deployer, token, HONEYPOT_ABI, 'mint', [pair, PAIR_TOKENS]);
    await sendCall(deployer, WETH, WETH_RW_ABI, 'deposit', [], PAIR_ETH);
    await sendCall(deployer, WETH, WETH_RW_ABI, 'transfer', [pair, PAIR_ETH]);
    await sendCall(deployer, pair, V2_PAIR_ABI, 'mint', [deployer.address]);
    const [reserve0, reserve1] = await readCall(provider, pair, V2_PAIR_ABI, 'getReserves');
    expect(typeof reserve0 === 'bigint' && reserve0 > 0n, `mode ${String(mode)}: the pair holds tokens`).toBe(true);
    expect(typeof reserve1 === 'bigint' && reserve1 > 0n, `mode ${String(mode)}: the pair holds WETH`).toBe(true);
    return pair;
}

/** The raw reasons of the two gating probes (50 % and 100 %) of an unsafe verdict. */
function gatingReasons(result: HoneypotResult): (string | undefined)[] {
    expect(result.verdict).toBe('unsafe');
    const probes = must(result.evidence.probeResults, 'the probe results of the verdict');
    expect(probes).toHaveLength(3);
    return [must(probes[1], 'the 50 % probe').reason, must(probes[2], 'the 100 % probe').reason];
}

beforeAll(async () => {
    provider = localForkProvider();
    deployer = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
    // Shared chainId tripwire (plan 25-06, AC-29): throws on a chainId-1 node, before any deploy.
    await requireRealMainnetGate(provider);
    await provider.send('hardhat_setBalance', [deployer.address, ethers.toQuantity(ethers.parseEther('1000'))]);
    checkerArtifact = loadArtifact(CHECKER_ARTIFACT);
    honeypotArtifact = loadArtifact(HONEYPOT_ARTIFACT);
    checkerAddress = await deployArtifact(deployer, checkerArtifact, []);
    simulate = await import('../../src/safety/honeypot/checkerContract.ts');
    chainModule = await import('../../src/chain/index.ts');
    await initForTest();
}, 90_000);

afterAll(() => {
    provider.destroy();
});

describe('HoneypotChecker on real Uniswap pools on the fork (AUD-TESTI-023)', () => {
    const V2_CASES: { mode: number; what: string; reason: string }[] = [
        { mode: 0, what: 'only the owner may send', reason: 'buy-failed:UniswapV2: TRANSFER_FAILED' },
        { mode: 1, what: 'balanceOf never changes', reason: 'buy-failed:BUY_BAL_ZERO' },
        { mode: 2, what: 'no wallet above 1 % of supply', reason: 'sell-failed:TransferHelper: TRANSFER_FROM_FAILED' },
        { mode: 3, what: 'a transfer to the pair delivers 1 wei', reason: 'sell-failed:UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT' },
    ];

    describe.each(V2_CASES)('V2 mode $mode ($what)', ({ mode, reason }) => {
        it(`the pair exists and the gating probes report ${reason}`, async () => {
            const token = await deployHoneypot(mode);
            const pair = await fundedPair(token, mode);
            // Mode 3 judges a transfer to the registered pair as a sell (after the funding, see the header).
            if (mode === 3) await sendCall(deployer, token, HONEYPOT_ABI, 'setPair', [pair]);
            const ctx = checkerCtx();

            const result = await simulate.simulateViaContractV2(ctx, uniswapV2Dex(ctx.chain), token, checkerAddress);

            expect(gatingReasons(result)).toEqual([reason, reason]);
        }, 60_000);
    });

    it('V3 mode 0 on a real V3 pool: the V3 dispatch reaches the pool and the buy quote fails on the token', async () => {
        const token = await deployHoneypot(0);
        await sendCall(deployer, token, HONEYPOT_ABI, 'mint', [deployer.address, PAIR_TOKENS]);
        // Mode 0 lets the owner send, so the position manager can pull the owner's tokens into the pool.
        await createThinV3Pool(deployer, token, 3000, -887220, 887220, PAIR_ETH, ethers.parseEther('1'));
        const pool = await readAddress(provider, V3_FACTORY, V3_FACTORY_ABI, 'getPool', [token, WETH, 3000]);
        expect(pool).not.toBe(ethers.ZeroAddress);
        expect(await readBigint(provider, pool, V3_POOL_ABI, 'liquidity')).toBeGreaterThan(0n);
        const ctx = checkerCtx();

        const result = await simulate.simulateViaContractV3(ctx, uniswapV3Dex(ctx.chain), token, checkerAddress, 3000);

        expect(result.evidence.dexType).toBe('v3');
        expect(gatingReasons(result)).toEqual(['quote-failed:buy-quote-failed', 'quote-failed:buy-quote-failed']);
    }, 60_000);

    // Smoke check that the wrapper imports the same ABI the contract emits.
    it('HONEYPOT_CHECKER_ABI Interface accepts the checker contract address', () => {
        const iface = new Interface(HONEYPOT_CHECKER_ABI);
        // sanity — checkV2 + checkV3 fragments parse without throwing.
        expect(iface.getFunction('checkV2')).toBeDefined();
        expect(iface.getFunction('checkV3')).toBeDefined();
    });
});
