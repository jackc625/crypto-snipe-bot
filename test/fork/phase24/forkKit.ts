// test/fork/phase24/forkKit.ts
// Phase 24 plan 24-04 — shared pieces of the Phase 24 fork checks (not a test file).
//
// Every check talks ONLY to the local Hardhat node test/fork/setup.ts starts (127.0.0.1:8545); the
// node fetches archive state itself (AC-73: a test worker never opens a connection to the archive
// host). Transactions are signed with the fork-only Hardhat key (D-TEST-WALLET-FORKONLY) or sent
// from an impersonated account on the local fork; nothing reaches a live network.
//
// The canonical Ethereum mainnet addresses below are public contract addresses (Uniswap
// deployments, WETH9), the same ones src/chainRegistry.ts and the fork fixtures use.

import * as fs from 'fs';
import * as path from 'path';
import { ethers } from 'ethers';
import { FORK_ONLY_TEST_KEY, requireRealMainnetGate } from '../helpers/realMainnetGate';

export const LOCAL_FORK_URL = 'http://127.0.0.1:8545';

export const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
export const V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
export const V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
export const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
export const V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
export const V3_QUOTER_V2 = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
export const V3_SWAP_ROUTER02 = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';

/** Today's routine exit slippage: CONFIG.slippagePercent (src/config.ts, 5 %) as integer bps. */
export const ROUTINE_SLIPPAGE_BPS = 500n;
/** Today's per-chain ETH snipe amount (src/chainRegistry.ts eth defaultSnipeAmount '0.01'). */
export const ETH_SNIPE_AMOUNT_WEI = ethers.parseEther('0.01');

export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
export const FIXTURES = path.join(REPO_ROOT, 'test', 'fork', 'fixtures');

export const ERC20_RW_ABI = [
    'function balanceOf(address) view returns (uint256)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function approve(address spender, uint256 amount) returns (bool)',
    'function transfer(address to, uint256 amount) returns (bool)',
];
export const WETH_RW_ABI = [...ERC20_RW_ABI, 'function deposit() payable', 'function withdraw(uint256)'];
export const V2_PAIR_RW_ABI = [
    'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
];
export const V3_POOL_RW_ABI = [
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function liquidity() view returns (uint128)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function fee() view returns (uint24)',
    'function tickSpacing() view returns (int24)',
];
export const V3_FACTORY_RW_ABI = ['function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)'];
export const V3_NPM_ABI = [
    'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)',
    'function mint(tuple(address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
    'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
    'function ownerOf(uint256 tokenId) view returns (address)',
    'event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
];
export const V3_ROUTER02_ABI = [
    'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
    'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] memory)',
    'function refundETH() payable',
];
export const V3_QUOTER_V2_RW_ABI = [
    'function quoteExactInputSingle(tuple(address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
];
export const V2_ROUTER_RW_ABI = [
    'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable',
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
    'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
];

/** A provider on the local Hardhat fork, with ethers' 250 ms identical-request cache off. */
export function localForkProvider(): ethers.JsonRpcProvider {
    return new ethers.JsonRpcProvider(LOCAL_FORK_URL, undefined, { cacheTimeout: -1 });
}

/** The fork-only Hardhat key on the local provider (never the prod key). */
export function forkWallet(provider: ethers.JsonRpcProvider): ethers.Wallet {
    return new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
}

/**
 * After a pin: refuse a real-mainnet node (layer b of the chain-id gate), turn automine on, and
 * give the fork-only wallet a known balance.
 */
export async function prepareFork(provider: ethers.JsonRpcProvider, wallet: ethers.Wallet, ethBalance = ethers.parseEther('1000')): Promise<void> {
    await requireRealMainnetGate(provider);
    await provider.send('evm_setIntervalMining', [0]);
    await provider.send('evm_setAutomine', [true]);
    await provider.send('hardhat_setBalance', [wallet.address, ethers.toQuantity(ethBalance)]);
}

/** One short line of revert text, withheld if it holds a URL (fork results never carry one). */
export function safeReason(err: unknown): string {
    const e = err as { shortMessage?: string; reason?: string; message?: string } | null;
    const reason = String(e?.reason ?? e?.shortMessage ?? e?.message ?? err).split('\n')[0].slice(0, 200);
    return /:\/\/|https?:|wss?:/i.test(reason) ? 'revert (message withheld: it held a URL)' : reason;
}

/** Send a transaction and return its receipt, or { reverted: true } when it reverts. */
export async function sendAndWait(send: () => Promise<ethers.TransactionResponse>): Promise<{ receipt: ethers.TransactionReceipt | null; reverted: boolean; reason: string | null }> {
    try {
        const tx = await send();
        const receipt = await tx.wait();
        return { receipt, reverted: receipt === null || receipt.status !== 1, reason: null };
    } catch (err) {
        return { receipt: null, reverted: true, reason: safeReason(err) };
    }
}

/** Impersonate `address` on the local fork with enough ETH for gas, and return its signer. */
export async function impersonate(provider: ethers.JsonRpcProvider, address: string): Promise<ethers.JsonRpcSigner> {
    await provider.send('hardhat_impersonateAccount', [address]);
    await provider.send('hardhat_setBalance', [address, ethers.toQuantity(ethers.parseEther('100'))]);
    return provider.getSigner(address);
}

export async function stopImpersonating(provider: ethers.JsonRpcProvider, address: string): Promise<void> {
    await provider.send('hardhat_stopImpersonatingAccount', [address]);
}

/** floor = quote × (10000 − bps) / 10000, bigint, rounded down, never above the quote (D-28). */
export function floorFromQuote(quote: bigint, slippageBps: bigint): bigint {
    if (slippageBps < 0n || slippageBps > 10000n) throw new Error(`floorFromQuote: slippage ${slippageBps} bps out of range`);
    return (quote * (10000n - slippageBps)) / 10000n;
}

/** A deadline far ahead of the fork's block time. */
export async function deadlineFrom(provider: ethers.JsonRpcProvider): Promise<bigint> {
    const block = await provider.getBlock('latest');
    return BigInt((block?.timestamp ?? Math.floor(Date.now() / 1000)) + 3600);
}

/** The FakeToken artifact compiled by the fork globalSetup (npx hardhat compile). */
export function fakeTokenArtifact(): { abi: ethers.InterfaceAbi; bytecode: string } {
    const p = path.join(REPO_ROOT, 'artifacts', 'contracts', 'FakeToken.sol', 'FakeToken.json');
    if (!fs.existsSync(p)) throw new Error(`FakeToken artifact missing at ${p}: the fork globalSetup compiles contracts first`);
    const a = JSON.parse(fs.readFileSync(p, 'utf8')) as { abi: ethers.InterfaceAbi; bytecode: string };
    return { abi: a.abi, bytecode: a.bytecode };
}

/** Deploy a FakeToken (public mint) on the fork and mint `supply` to the wallet. */
export async function deployFakeToken(wallet: ethers.Wallet, name: string, supply: bigint): Promise<ethers.Contract> {
    const { abi, bytecode } = fakeTokenArtifact();
    const factory = new ethers.ContractFactory(abi, bytecode, wallet);
    const c = (await factory.deploy(name, name)) as ethers.Contract;
    await c.waitForDeployment();
    const tx = (await c.getFunction('mint')(wallet.address, supply)) as ethers.TransactionResponse;
    await tx.wait();
    return c;
}

/**
 * Create a real Uniswap V3 pool (through the real factory, via the real NonfungiblePositionManager)
 * for WETH and `token` at 1:1 raw price (tick 0), and mint one position in [tickLower, tickUpper]
 * with the given desired amounts. Returns the pool address and both token orderings.
 */
export async function createThinV3Pool(
    wallet: ethers.Wallet,
    token: string,
    fee: number,
    tickLower: number,
    tickUpper: number,
    wethAmount: bigint,
    tokenAmount: bigint,
): Promise<{ pool: string; token0: string; token1: string; tokenId: bigint; liquidity: bigint }> {
    const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
    await (await weth.getFunction('deposit')({ value: wethAmount })).wait();
    await (await weth.getFunction('approve')(V3_NPM, ethers.MaxUint256)).wait();
    const tok = new ethers.Contract(token, ERC20_RW_ABI, wallet);
    await (await tok.getFunction('approve')(V3_NPM, ethers.MaxUint256)).wait();
    const [token0, token1] = token.toLowerCase() < WETH.toLowerCase() ? [token, WETH] : [WETH, token];
    const npm = new ethers.Contract(V3_NPM, V3_NPM_ABI, wallet);
    await (await npm.getFunction('createAndInitializePoolIfNecessary')(token0, token1, fee, 1n << 96n)).wait();
    const factory = new ethers.Contract(V3_FACTORY, V3_FACTORY_RW_ABI, wallet.provider);
    const pool = (await factory.getFunction('getPool')(token0, token1, fee)) as string;
    const [amount0Desired, amount1Desired] = token0 === WETH ? [wethAmount, tokenAmount] : [tokenAmount, wethAmount];
    const params = {
        token0,
        token1,
        fee,
        tickLower,
        tickUpper,
        amount0Desired,
        amount1Desired,
        amount0Min: 0n,
        amount1Min: 0n,
        recipient: wallet.address,
        deadline: await deadlineFrom(wallet.provider as ethers.JsonRpcProvider),
    };
    const minted = (await npm.getFunction('mint').staticCall(params)) as [bigint, bigint, bigint, bigint];
    await (await npm.getFunction('mint')(params)).wait();
    return { pool, token0, token1, tokenId: minted[0], liquidity: minted[1] };
}

/** Read a fixture under test/fork/fixtures (relative path). */
export function fixtureFile(rel: string): string {
    return path.join(FIXTURES, ...rel.split('/'));
}
