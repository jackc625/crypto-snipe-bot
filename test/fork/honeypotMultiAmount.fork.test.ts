// test/fork/honeypotMultiAmount.fork.test.ts
// The checker's three probe sizes (1 %, 50 %, 100 % of the snipe amount, D-AGGREGATION) against Honeypot.sol mode 4
// (amount-tiered: any transfer above amountTierThreshold reverts; mints and burns are exempt) on a real Uniswap V2
// pair on the fork (Phase 18 plan 18-09 Task 3; reworked by Phase 28 plan 28-30, AUD-TESTI-023).
//
// The pair is funded directly (tokens minted into the pair, WETH sent to it, the pair's own mint), so it exists
// whatever the threshold, and its reserves are asserted before the checker runs (before, Test 7's router LP add
// moved 100,000 tokens past a 30-token threshold, so no pool was ever created and the not-safe verdict came from the
// missing pool, not from the amount tiers).
//
//   Test 7: the threshold (30 tokens) sits between the 1 % probe (about 3 tokens) and the 50 % probe (about 150):
//     the 1 % probe passes; the 50 % and 100 % probes' buys revert when the pair sends the tokens out
//     (AMOUNT_TIER_BLOCKED inside the token, which the pair reports as UniswapV2: TRANSFER_FAILED), so the verdict
//     is unsafe on the gating probes.
//   Test 8: the threshold (1,000,000 tokens) is above every probe: no probe reverts, the verdict is safe.
// The intended "1 % probe reverts, 50 % and 100 % pass" case cannot be built with mode 4 (any threshold under the
// 1 % probe is under the larger probes too); test/integration/honeypotDispatch.test.ts Test 12 covers the
// advisory 1 % probe.
//
// Safety: requireRealMainnetGate runs in beforeAll before any deploy; the deployer is FORK_ONLY_SECOND_KEY (Hardhat
// account #1, test/fork/helpers/realMainnetGate.ts). A missing compiled artifact fails the file (AC-28).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import * as path from 'path';
import { requireRealMainnetGate, FORK_ONLY_SECOND_KEY } from './helpers/realMainnetGate.ts';
import { loadArtifact, deployArtifact, sendCall, readAddress, readCall, type Artifact } from './helpers/forkCall.ts';
import { forkEthChain, forkEthContext, silentLogger, uniswapV2Dex } from './helpers/forkChain.ts';
import { localForkProvider, WETH, WETH_RW_ABI, V2_FACTORY } from './phase24/forkKit.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';
import type { ChainContext } from '../../src/chain/index.ts';

const CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');
const HONEYPOT_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/test/fixtures/contracts/Honeypot.sol/Honeypot.json');

const V2_FACTORY_ABI = [
    'function createPair(address tokenA, address tokenB) returns (address pair)',
    'function getPair(address tokenA, address tokenB) view returns (address pair)',
];
const V2_PAIR_ABI = [
    'function mint(address to) returns (uint256 liquidity)',
    'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)',
];
const HONEYPOT_ABI = ['function mint(address to, uint256 amount)'];

/** The pair: 100,000 tokens against 1 ETH; the 0.003 ETH snipe buys about 300 tokens. */
const PAIR_TOKENS = ethers.parseEther('100000');
const PAIR_ETH = ethers.parseEther('1');

let provider: ethers.JsonRpcProvider;
let deployer: ethers.Wallet;
let checkerArtifact: Artifact;
let honeypotArtifact: Artifact;
let checkerAddress: string;
let simulate: typeof import('../../src/safety/honeypot/checkerContract.ts');
let chainModule: typeof import('../../src/chain/index.ts');

/** A mode-4 Honeypot.sol with the threshold, in a real V2 pair funded directly; its reserves asserted. */
async function deployMode4Pair(amountTierThreshold: bigint): Promise<string> {
    const token = await deployArtifact(deployer, honeypotArtifact, ['HP4', 'HP4', 4, amountTierThreshold]);
    await sendCall(deployer, V2_FACTORY, V2_FACTORY_ABI, 'createPair', [token, WETH]);
    const pair = await readAddress(provider, V2_FACTORY, V2_FACTORY_ABI, 'getPair', [token, WETH]);
    // A mint is exempt from the threshold, so the pair holds its tokens whatever the threshold.
    await sendCall(deployer, token, HONEYPOT_ABI, 'mint', [pair, PAIR_TOKENS]);
    await sendCall(deployer, WETH, WETH_RW_ABI, 'deposit', [], PAIR_ETH);
    await sendCall(deployer, WETH, WETH_RW_ABI, 'transfer', [pair, PAIR_ETH]);
    await sendCall(deployer, pair, V2_PAIR_ABI, 'mint', [deployer.address]);
    const [reserve0, reserve1] = await readCall(provider, pair, V2_PAIR_ABI, 'getReserves');
    expect(typeof reserve0 === 'bigint' && reserve0 > 0n, 'the pair holds tokens').toBe(true);
    expect(typeof reserve1 === 'bigint' && reserve1 > 0n, 'the pair holds WETH').toBe(true);
    return token;
}

function checkerCtx(): ChainContext {
    const chain = forkEthChain(chainModule);
    return forkEthContext(
        {
            ...chain,
            snipeAmount: '0.003',
            honeypotChecker: { method: 'on-chain-contract', deployedAddress: checkerAddress, maxBuyTaxBps: 10000, maxSellTaxBps: 10000 },
        },
        provider,
        deployer,
        silentLogger(),
    );
}

beforeAll(async () => {
    provider = localForkProvider();
    deployer = new ethers.Wallet(FORK_ONLY_SECOND_KEY, provider);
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

describe('multi-amount probes against Honeypot.sol mode 4 on a real V2 pair (AUD-TESTI-023)', () => {
    it('Test 7: a threshold between the 1 % and 50 % probes: the 1 % probe passes, the 50 % and 100 % buys revert, unsafe', async () => {
        const token = await deployMode4Pair(ethers.parseEther('30'));
        const ctx = checkerCtx();

        const result = await simulate.simulateViaContractV2(ctx, uniswapV2Dex(ctx.chain), token, checkerAddress);

        expect(result.verdict).toBe('unsafe');
        const probes = must(result.evidence.probeResults, 'the probe results of the verdict');
        expect(probes.map((p) => p.ok)).toEqual([true, false, false]);
        expect(probes.map((p) => p.reason)).toEqual([undefined, 'buy-failed:UniswapV2: TRANSFER_FAILED', 'buy-failed:UniswapV2: TRANSFER_FAILED']);
    }, 60_000);

    it('Test 8 (tightened): a threshold above the 100 % probe: no probe reverts, safe', async () => {
        const token = await deployMode4Pair(ethers.parseEther('1000000'));
        const ctx = checkerCtx();

        const result = await simulate.simulateViaContractV2(ctx, uniswapV2Dex(ctx.chain), token, checkerAddress);

        expect(result.verdict).toBe('safe');
        const probes = must(result.evidence.probeResults, 'the probe results of the verdict');
        expect(probes.map((p) => p.ok)).toEqual([true, true, true]);
    }, 60_000);
});
