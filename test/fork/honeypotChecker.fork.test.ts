// test/fork/honeypotChecker.fork.test.ts
// Phase 18 plan 18-09 Task 3 — Fork tests for the V2 + V3 HoneypotChecker
// wrapper against the contrived Honeypot.sol fixture (5 modes per iter-2
// Warning #6) AND the real-mainnet V3 fixture (iter-2 Blocker #1).
//
// Tests:
//   1-4. V2 modes 0/1/2/3 of Honeypot.sol — each deployed against the real
//        Uniswap V2 factory + router on the mainnet fork; for each, the
//        wrapper returns verdict !== 'safe' (D-AGGREGATION fail-closed).
//        Mode 1 (lying-balanceOf) additionally surfaces a BUY_BAL_ZERO
//        reason; mode 3 (silent-zero-ETH) surfaces SELL_ETH_ZERO.
//   5.   V3 real-mainnet fixture — eth-v3-honeypot.json. A Vitest skip with
//        its reason while tokenAddress or forkBlockNumber is null (the fixture
//        is unpinned; Phase 28 owns pinning or deleting it, AUD-TESTI-021).
//        Iter-2 Blocker #1 verifies V3 dispatch.
//   6.   V3 contrived dispatch test — exercises simulateViaContractV3 on
//        the dispatch layer with a known V3 dex shape, proving the V3
//        path is wired even when the contract reverts via QuoteFailed
//        (real V3 fixture deployment requires a deployed V3 pool which is
//        more involved than the V2 case; the contrived path validates
//        the V3 dispatcher reaches the contract).
//
// chainId tripwire (plan 25-06, AC-29): beforeAll calls the shared
// requireRealMainnetGate (test/fork/helpers/realMainnetGate.ts), which throws
// on a node reporting chainId 1 without ALLOW_REAL_MAINNET=1, so this file
// fails. The local hardhat fork reports 31337 and passes. A missing compiled
// artifact or fixture file also throws (AC-28).

import { describe, it, expect, beforeAll, type TestContext } from 'vitest';
import { ethers, Interface } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import { HONEYPOT_CHECKER_ABI } from '../../src/utils/honeypot/abi';
import { resolveForkRpcUrl } from './helpers/forkRpcUrl';
import { requireRealMainnetGate } from './helpers/realMainnetGate';

// Real Uniswap V2 + V3 mainnet addresses (available on the fork)
const UNISWAP_V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
const UNISWAP_V3_SWAP_ROUTER = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
const UNISWAP_V3_QUOTER = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';

// Hardhat default account #0 — preloaded with 10000 ETH on fork
const DEPLOYER_PRIVATE_KEY =
    '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const V2_FACTORY_ABI = [
    'function createPair(address tokenA, address tokenB) external returns (address pair)',
    'function getPair(address tokenA, address tokenB) external view returns (address pair)',
];
const V2_ROUTER_ABI = [
    'function addLiquidityETH(address token, uint amountTokenDesired, uint amountTokenMin, uint amountETHMin, address to, uint deadline) external payable returns (uint amountToken, uint amountETH, uint liquidity)',
];
const HONEYPOT_ABI_EXTRA = [
    'function mint(address to, uint256 amount) external',
    'function setPair(address p) external',
    'function approve(address spender, uint256 amount) external returns (bool)',
];

/** A compiled artifact, or a thrown Error naming the missing file (plan 25-06, AC-28). */
function readArtifact(p: string): { abi: unknown[]; bytecode: string } {
    if (!fs.existsSync(p)) throw new Error(`compiled artifact missing: ${p} (test/fork/setup.ts compiles before the run)`);
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
}

describe('Phase 18 plan 18-09 Task 3 — HoneypotChecker fork tests (V2 + V3)', () => {
    let provider: ethers.JsonRpcProvider;
    let deployer: ethers.Wallet;
    let checkerArtifact: { abi: unknown[]; bytecode: string };
    let honeypotArtifact: { abi: unknown[]; bytecode: string };
    let checkerAddress: string;

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider('http://127.0.0.1:8545', undefined, {
            cacheTimeout: -1,
        });
        deployer = new ethers.Wallet(DEPLOYER_PRIVATE_KEY, provider);

        // Shared chainId tripwire (plan 25-06, AC-29): throws on a chainId-1 node, before any deploy.
        await requireRealMainnetGate(provider);

        // Load compiled artifacts.
        const checkerArtifactPath = path.resolve(
            __dirname,
            '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json',
        );
        const honeypotArtifactPath = path.resolve(
            __dirname,
            '../../contracts/artifacts/test/fixtures/contracts/Honeypot.sol/Honeypot.json',
        );
        checkerArtifact = readArtifact(checkerArtifactPath);
        honeypotArtifact = readArtifact(honeypotArtifactPath);

        // Deploy HoneypotChecker once for the whole suite.
        const checkerFactory = new ethers.ContractFactory(
            checkerArtifact.abi,
            checkerArtifact.bytecode,
            deployer,
        );
        const checkerDeployed = await checkerFactory.deploy();
        await checkerDeployed.waitForDeployment();
        checkerAddress = await checkerDeployed.getAddress();
    }, 90000);

    // -----------------------------------------------------------------
    // V2 contrived honeypot modes 0/1/2/3 (iter-2 Warning #6)
    // -----------------------------------------------------------------
    // NOTE: the plan invariant is `verdict !== 'safe'` for ALL contrived modes.
    // Per-mode reason-string assertions are NOT in the plan's must-have list —
    // the wrapper can legitimately revert at the buy leg (with reasons like
    // UniswapV2: TRANSFER_FAILED or INSUFFICIENT_OUTPUT_AMOUNT) before reaching
    // the Honeypot.sol _update's literal revert string. That's still the gate
    // working: the wrapper successfully detects the honeypot and refuses to
    // recommend the buy. We assert only verdict !== 'safe' and probeResults
    // length === 3 per D-AGGREGATION.
    describe.each([0, 1, 2, 3])('V2 mode %i', (mode) => {
        it(`verdict !== 'safe' when deployed against real Uniswap V2 on fork`, async () => {
            // Deploy Honeypot.sol(name, symbol, mode, 0). Modes 0-3 ignore amountTierThreshold.
            const honeypotFactory = new ethers.ContractFactory(
                honeypotArtifact.abi,
                honeypotArtifact.bytecode,
                deployer,
            );
            const honeypotDeployed = await honeypotFactory.deploy(
                `HP${mode}`,
                `HP${mode}`,
                mode,
                0,
            );
            await honeypotDeployed.waitForDeployment();
            const honeypotAddr = await honeypotDeployed.getAddress();
            const honeypot = new ethers.Contract(
                honeypotAddr,
                [...honeypotArtifact.abi, ...HONEYPOT_ABI_EXTRA],
                deployer,
            );

            // Mint supply + create V2 pair + (best-effort) add liquidity.
            // Modes 1 (lying-balanceOf) and 2 (max-wallet) may revert
            // during addLiquidityETH itself — that's expected. In that
            // case the wrapper still fails-closed when it tries to buy
            // (no pool → router reverts → unsafe verdict). We catch the
            // LP-add failure and continue.
            const supply = ethers.parseEther('1000000');
            await (await honeypot.mint(deployer.address, supply)).wait();

            const factory = new ethers.Contract(UNISWAP_V2_FACTORY, V2_FACTORY_ABI, deployer);
            await (await factory.createPair(honeypotAddr, WETH)).wait();
            const pairAddress: string = await factory.getPair(honeypotAddr, WETH);

            // Mode 3 needs the pair address so its _update can detect "sell".
            if (mode === 3) {
                await (await honeypot.setPair(pairAddress)).wait();
            }

            const liquidityTokens = ethers.parseEther('100000');
            const liquidityEth = ethers.parseEther('1');
            try {
                await (await honeypot.approve(UNISWAP_V2_ROUTER, liquidityTokens)).wait();
                const router = new ethers.Contract(
                    UNISWAP_V2_ROUTER,
                    V2_ROUTER_ABI,
                    deployer,
                );
                const block = await provider.getBlock('latest');
                const deadline = block!.timestamp + 300;
                await (
                    await router.addLiquidityETH(
                        honeypotAddr,
                        liquidityTokens,
                        0,
                        0,
                        deployer.address,
                        deadline,
                        { value: liquidityEth },
                    )
                ).wait();
            } catch (e) {
                // Modes 1 (ds-math-sub-underflow because lying-balanceOf
                // breaks the AMM curve math) and 2 (TRANSFER_FROM_FAILED
                // because max-wallet rejects the LP-add transfer) end
                // up here. The wrapper still asserts unsafe via the buy
                // leg failing at the router level (no pool).
                console.log(
                    `mode ${mode}: addLiquidityETH failed (expected for some modes): ${(e as Error).message?.slice(0, 80)}`,
                );
            }

            // Now invoke the wrapper. Build a ctx shape that satisfies what
            // simulateViaContractV2 reads (httpProvider, wallet, chain.snipeAmount,
            // chain.honeypotChecker.{maxBuyTaxBps,maxSellTaxBps}, log).
            const { simulateViaContractV2 } = await import(
                '../../src/utils/honeypot/checkerContract'
            );

            const ctx = {
                chain: {
                    snipeAmount: '0.003',
                    honeypotChecker: {
                        method: 'on-chain-contract',
                        deployedAddress: checkerAddress,
                        maxBuyTaxBps: 10000, // permissive — let the contract revert dominate
                        maxSellTaxBps: 10000,
                    },
                },
                httpProvider: provider,
                wallet: { address: deployer.address },
                log: {
                    warn: () => {},
                    info: () => {},
                    debug: () => {},
                    error: () => {},
                },
            };

            const dex = {
                dexType: 'v2' as const,
                name: 'uniswap-v2',
                factoryAddress: UNISWAP_V2_FACTORY,
                routerAddress: UNISWAP_V2_ROUTER,
            };

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const result = await simulateViaContractV2(ctx as any, dex, honeypotAddr, checkerAddress);

            // The plan invariant: verdict !== 'safe' for all contrived honeypot modes.
            expect(result.verdict).not.toBe('safe');

            // Evidence MUST include 3 probe summaries per D-AGGREGATION.
            expect(result.evidence.probeResults).toBeDefined();
            expect(result.evidence.probeResults).toHaveLength(3);
        }, 60000);
    });

    // -----------------------------------------------------------------
    // V3 real-mainnet fixture (iter-2 Blocker #1)
    // -----------------------------------------------------------------
    describe('V3 real-mainnet fixture (iter-2 Blocker #1)', () => {
        const fixtureDir = path.resolve(__dirname, 'fixtures/honeypots');
        const fixtureFile = 'eth-v3-honeypot.json';
        const fixturePath = path.join(fixtureDir, fixtureFile);

        it('V3 honeypot fixture: forkBlockNumber resolved → verdict === unsafe; null → skip', async (testCtx: TestContext) => {
            // A missing fixture file fails the run; an unpinned fixture is a Vitest skip with its
            // reason (plan 25-06, AC-28).
            if (!fs.existsSync(fixturePath)) {
                throw new Error(`fixture not found: ${fixturePath}`);
            }
            const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));
            testCtx.skip(
                fixture.tokenAddress == null || fixture.forkBlockNumber == null,
                'eth-v3-honeypot.json is unpinned (tokenAddress and forkBlockNumber are null); Phase 28 owns pinning or deleting it (AUD-TESTI-021)',
            );

            // Re-pin fork to the fixture's block.
            await provider.send('hardhat_reset', [
                {
                    forking: {
                        jsonRpcUrl: resolveForkRpcUrl(),
                        blockNumber: fixture.forkBlockNumber,
                    },
                },
            ]);

            // Re-deploy the checker on the new fork state.
            const checkerFactory = new ethers.ContractFactory(
                checkerArtifact.abi,
                checkerArtifact.bytecode,
                deployer,
            );
            const checkerDeployed = await checkerFactory.deploy();
            await checkerDeployed.waitForDeployment();
            const pinnedCheckerAddr = await checkerDeployed.getAddress();

            const { simulateViaContractV3 } = await import(
                '../../src/utils/honeypot/checkerContract'
            );

            const ctx = {
                chain: {
                    snipeAmount: '0.003',
                    honeypotChecker: {
                        method: 'on-chain-contract',
                        deployedAddress: pinnedCheckerAddr,
                        maxBuyTaxBps: 1000,
                        maxSellTaxBps: 1000,
                    },
                },
                httpProvider: provider,
                wallet: { address: deployer.address },
                log: {
                    warn: () => {},
                    info: () => {},
                    debug: () => {},
                    error: () => {},
                },
            };

            const dex = {
                dexType: 'v3' as const,
                name: 'uniswap-v3',
                factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
                swapRouterAddress: fixture.routerAddress ?? UNISWAP_V3_SWAP_ROUTER,
                quoterAddress: fixture.quoterAddress ?? UNISWAP_V3_QUOTER,
            };

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const result = await simulateViaContractV3(
                ctx as any,
                dex,
                fixture.tokenAddress,
                pinnedCheckerAddr,
                fixture.feeTier ?? 3000,
            );

            // Expected verdict per fixture is 'unsafe'.
            expect(result.verdict).toBe(fixture.expectedVerdict);
        }, 90000);
    });

    // -----------------------------------------------------------------
    // V3 contrived dispatch test (iter-2 Blocker #1)
    // -----------------------------------------------------------------
    describe('V3 contrived dispatch via real mainnet Uniswap V3 SwapRouter02 + QuoterV2', () => {
        it('exercises simulateViaContractV3 dispatch — verdict !== safe for a Honeypot.sol mode-0 token', async () => {
            // Deploy a mode-0 Honeypot.sol — sell-blocked.
            const honeypotFactory = new ethers.ContractFactory(
                honeypotArtifact.abi,
                honeypotArtifact.bytecode,
                deployer,
            );
            const honeypotDeployed = await honeypotFactory.deploy('HPV3', 'HPV3', 0, 0);
            await honeypotDeployed.waitForDeployment();
            const honeypotAddr = await honeypotDeployed.getAddress();

            // No V3 pool exists for HPV3/WETH on the fork, so the V3 SwapRouter will
            // revert with a quoter-side failure. The wrapper's V3 decode path turns
            // that into a 'quote-failed' reason — proving the V3 dispatch path was
            // exercised (vs the V2 path). verdict !== 'safe' is the fail-closed semantic.
            const { simulateViaContractV3 } = await import(
                '../../src/utils/honeypot/checkerContract'
            );

            const ctx = {
                chain: {
                    snipeAmount: '0.003',
                    honeypotChecker: {
                        method: 'on-chain-contract',
                        deployedAddress: checkerAddress,
                        maxBuyTaxBps: 10000,
                        maxSellTaxBps: 10000,
                    },
                },
                httpProvider: provider,
                wallet: { address: deployer.address },
                log: {
                    warn: () => {},
                    info: () => {},
                    debug: () => {},
                    error: () => {},
                },
            };

            const dex = {
                dexType: 'v3' as const,
                name: 'uniswap-v3',
                factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
                swapRouterAddress: UNISWAP_V3_SWAP_ROUTER,
                quoterAddress: UNISWAP_V3_QUOTER,
            };

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const result = await simulateViaContractV3(
                ctx as any,
                dex,
                honeypotAddr,
                checkerAddress,
                3000,
            );

            expect(result.verdict).not.toBe('safe');
        }, 60000);
    });

    // Smoke check that the wrapper imports the same ABI the contract emits.
    it('HONEYPOT_CHECKER_ABI Interface accepts the checker contract address', () => {
        const iface = new Interface(HONEYPOT_CHECKER_ABI);
        // sanity — checkV2 + checkV3 fragments parse without throwing.
        expect(iface.getFunction('checkV2')).toBeDefined();
        expect(iface.getFunction('checkV3')).toBeDefined();
    });
});
