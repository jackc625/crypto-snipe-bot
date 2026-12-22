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
import { FORK_ONLY_TEST_KEY, requireRealMainnetGate } from '../helpers/realMainnetGate.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const LOCAL_FORK_URL = 'http://127.0.0.1:8545';

export const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
export const V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
export const V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
export const V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
export const V3_QUOTER_V2 = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
export const V3_SWAP_ROUTER02 = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';

/** Today's routine exit slippage: CONFIG.slippagePercent (src/config.ts, 5 %) as integer bps. */
export const ROUTINE_SLIPPAGE_BPS = 500n;
/** Today's per-chain ETH snipe amount (src/chainRegistry.ts eth defaultSnipeAmount '0.01'). */
export const ETH_SNIPE_AMOUNT_WEI = ethers.parseEther('0.01');

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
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
const V3_FACTORY_RW_ABI = ['function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)'];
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
    // The next block follows the pinned block in time (not the wall clock), so a re-run at the same
    // block sees the same block times to within the seconds the run itself takes (AC-53).
    const latest = await provider.getBlock('latest');
    if (latest) await provider.send('evm_setNextBlockTimestamp', [ethers.toQuantity(latest.timestamp + 1)]);
}

/** The JSON-RPC error object the node sent, as ethers keeps it (`error`, or `info.error`), if any. */
function nodeRpcError(err: unknown): { message?: unknown; data?: unknown } | null {
    const e = err as { error?: unknown; info?: { error?: unknown } } | null;
    for (const c of [e?.error, e?.info?.error]) {
        if (c && typeof c === 'object' && typeof (c as { message?: unknown }).message === 'string') return c;
    }
    return null;
}

/** Error(string) or Panic(uint256) return data, decoded; null for anything else. */
function decodeRevertData(data: unknown): string | null {
    const hex =
        typeof data === 'string'
            ? data
            : data && typeof data === 'object' && typeof (data as { data?: unknown }).data === 'string'
              ? (data as { data: string }).data
              : null;
    if (!hex || !/^0x[0-9a-fA-F]*$/.test(hex)) return null;
    try {
        if (hex.startsWith('0x08c379a0')) return `Error(${JSON.stringify(ethers.AbiCoder.defaultAbiCoder().decode(['string'], '0x' + hex.slice(10))[0])})`;
        if (hex.startsWith('0x4e487b71'))
            return `Panic(0x${(ethers.AbiCoder.defaultAbiCoder().decode(['uint256'], '0x' + hex.slice(10))[0] as bigint).toString(16)})`;
    } catch {
        return null;
    }
    return null;
}

/**
 * One short line of revert text, withheld if it holds a URL (fork results never carry one).
 *
 * ethers 6.16 (JsonRpcApiProvider.getRpcError) answers any eth_sendTransaction /
 * eth_sendRawTransaction error it cannot classify (a nonce, funds or replacement error) with the
 * generic UNKNOWN_ERROR "could not coalesce error" and keeps the node's own JSON-RPC error in
 * `error`; Hardhat's node puts its revert text in that error's `message` and the return data in
 * `data.data` (hardhat-network/jsonrpc/handler.js _handleError). The operator's second fork run
 * (2026-11-15) recorded "could not coalesce error" for every revert because only the ethers text was
 * read (24-04 repair route). The node's message (and decoded Error(string)/Panic data when the message
 * does not already carry it) is now the reason; a 0x hex run longer than 32 bytes is shortened to its
 * first 4 bytes and length, so the fork-results extractor can classify the recorded text.
 */
export function safeReason(err: unknown): string {
    const e = err as { shortMessage?: string; reason?: string; message?: string } | null;
    const node = nodeRpcError(err);
    let reason: string;
    if (typeof e?.reason === 'string' && e.reason !== '') {
        reason = e.reason;
    } else if (node) {
        reason = String(node.message).replace(/^Error:\s*/, '');
        const decoded = decodeRevertData(node.data);
        if (decoded && !reason.includes(decoded.replace(/^Error\("(.*)"\)$/, '$1'))) reason += ` [${decoded}]`;
    } else {
        reason = String(e?.shortMessage ?? e?.message ?? err);
    }
    reason = must(reason.split('\n')[0], 'the first line of the revert reason')
        .replace(/0x[0-9a-fA-F]{65,}/g, (m) => `${m.slice(0, 10)}...(${(m.length - 2) / 2} bytes)`)
        .slice(0, 240);
    return /:\/\/|https?:|wss?:/i.test(reason) ? 'revert (message withheld: it held a URL)' : reason;
}

/** Send a transaction and return its receipt, or { reverted: true } when it reverts. */
export async function sendAndWait(
    send: () => Promise<ethers.TransactionResponse>,
): Promise<{ receipt: ethers.TransactionReceipt | null; reverted: boolean; reason: string | null }> {
    try {
        const tx = await send();
        const receipt = await tx.wait();
        return { receipt, reverted: receipt === null || receipt.status !== 1, reason: null };
    } catch (err) {
        return { receipt: null, reverted: true, reason: safeReason(err) };
    }
}

/**
 * Impersonate `address` on the local fork with enough ETH for gas, and return its signer.
 *
 * The signer is built directly (new JsonRpcSigner), never with provider.getSigner(address): ethers
 * 6.16 getSigner looks the address up in eth_accounts and throws "invalid account" when it is not
 * there, and Hardhat's eth_accounts lists only its configured accounts, never an impersonated one
 * (the operator's first fork run, 2026-11-15: all five failing phase24 cases stopped here, at
 * JsonRpcProvider.getSigner, before reaching their asserted outcome). The signer sends
 * eth_sendTransaction with `from` = the impersonated address, which hardhat_impersonateAccount
 * authorises (the hardhat-ethers getImpersonatedSigner route).
 */
export async function impersonate(provider: ethers.JsonRpcProvider, address: string): Promise<ethers.JsonRpcSigner> {
    await provider.send('hardhat_impersonateAccount', [address]);
    await provider.send('hardhat_setBalance', [address, ethers.toQuantity(ethers.parseEther('100'))]);
    return new ForkImpersonatedSigner(provider, ethers.getAddress(address));
}

/** The priority fee an impersonated send gets when it names no fee of its own (1 gwei). */
export const FORK_DEFAULT_PRIORITY_FEE = 1_000_000_000n;

/** The fee fields of a mined transaction: gasPrice for a legacy or EIP-2930 one, the two EIP-1559 fields otherwise. */
export interface TxFees {
    gasPrice: bigint | null;
    maxFeePerGas: bigint | null;
    maxPriorityFeePerGas: bigint | null;
}

/** The fee fields of a mined transaction as ethers returns it (type 2 and later carry the EIP-1559 pair). */
function txFeesOf(t: { type?: number | null; gasPrice?: bigint | null; maxFeePerGas?: bigint | null; maxPriorityFeePerGas?: bigint | null }): TxFees {
    const eip1559 = t.maxFeePerGas != null && t.maxPriorityFeePerGas != null && (t.type == null || t.type >= 2);
    return eip1559
        ? { gasPrice: null, maxFeePerGas: t.maxFeePerGas as bigint, maxPriorityFeePerGas: t.maxPriorityFeePerGas as bigint }
        : { gasPrice: t.gasPrice ?? null, maxFeePerGas: null, maxPriorityFeePerGas: null };
}

/**
 * The fee fields to send a (replayed or impersonated) transaction with on the local fork, given the
 * next block's base fee:
 *   - its own mined EIP-1559 fees when their maxFeePerGas covers the next base fee ('original': the
 *     replay pays what the mainnet transaction paid, so tx.gasprice matches in the block after a pin);
 *     else its own priority fee on maxFeePerGas = 2 x base + that priority fee ('raised');
 *   - its own legacy gasPrice when it covers the next base fee ('original'), else 2 x base + 1 gwei;
 *   - with no fee fields: maxFeePerGas = 2 x base + 1 gwei, priority 1 gwei ('default').
 * Added by the 24-04 repair route (third round): every impersonated send left its fee for the node to
 * fill in, and right after a pin the node's filled-in maxFeePerGas (0.25 to 0.33 gwei, different in
 * each run) was below the pinned next block's base fee (9.07 gwei for HORSE), so the node refused
 * the transaction before it ran.
 */
export function replayFeeFields(
    fees: TxFees | null,
    nextBaseFee: bigint,
): { fields: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint }; source: 'original' | 'raised' | 'default' } {
    if (fees && fees.maxFeePerGas !== null && fees.maxPriorityFeePerGas !== null) {
        if (fees.maxFeePerGas >= nextBaseFee)
            return { fields: { maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }, source: 'original' };
        return { fields: { maxFeePerGas: 2n * nextBaseFee + fees.maxPriorityFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }, source: 'raised' };
    }
    if (fees && fees.gasPrice !== null) {
        if (fees.gasPrice >= nextBaseFee) return { fields: { gasPrice: fees.gasPrice }, source: 'original' };
        return { fields: { gasPrice: 2n * nextBaseFee + FORK_DEFAULT_PRIORITY_FEE }, source: 'raised' };
    }
    return { fields: { maxFeePerGas: 2n * nextBaseFee + FORK_DEFAULT_PRIORITY_FEE, maxPriorityFeePerGas: FORK_DEFAULT_PRIORITY_FEE }, source: 'default' };
}

/** The highest fee a sender may pay per gas with these fields (for a balance top-up). */
function maxFeeOf(fields: { maxFeePerGas: bigint } | { gasPrice: bigint }): bigint {
    return 'gasPrice' in fields ? fields.gasPrice : fields.maxFeePerGas;
}

/** The base fee of a raw block answer, or null. */
async function rawBaseFee(provider: { send(method: string, params: unknown[]): Promise<unknown> }, tag: string): Promise<bigint | null> {
    try {
        const b = (await provider.send('eth_getBlockByNumber', [tag, false])) as { baseFeePerGas?: unknown } | null;
        return b && typeof b.baseFeePerGas === 'string' ? BigInt(b.baseFeePerGas) : null;
    } catch {
        return null;
    }
}

/**
 * The next block's base fee on the local fork: the pending block's (the base fee the node checks a
 * new transaction against, the one its refusal names), else the EIP-1559 bound over the latest block
 * (latest + ceil(latest / 8), the most one block can rise), so a fee built on it is accepted. 0 when
 * neither block carries a base fee.
 */
export async function nextBlockBaseFee(provider: { send(method: string, params: unknown[]): Promise<unknown> }): Promise<bigint> {
    const pending = await rawBaseFee(provider, 'pending');
    if (pending !== null) return pending;
    const latest = await rawBaseFee(provider, 'latest');
    return latest === null ? 0n : latest + (latest + 7n) / 8n;
}

/**
 * The fee fields of a send the test itself makes from the fork wallet (a buy, a WETH wrap or approve):
 * 2 x the next block's base fee + FORK_DEFAULT_PRIORITY_FEE (replayFeeFields with no fees), where the
 * next block's base fee is the larger of nextBlockBaseFee and `setNextBaseFee`, the base fee a
 * hardhat_setNextBlockBaseFeePerGas set for the next block (0n when the test set none). The price the
 * send pays is still the block's base fee + the priority fee; only the cap moves.
 *
 * 24-16 repair (the post-fix replay's run 1, 2026-11-19): with no fee fields, ethers prices a wallet
 * send at 2 x the LATEST block's base fee + 1 gwei. Right after a pin whose next block's base fee was
 * set to 10 gwei, the latest block is the pinned one: at the low-fee pins (0.045 to 0.575 gwei) that
 * cap was 1.09 to 2.15 gwei and the node refused every buy before it ran ("maxFeePerGas (...) is too
 * low for the next block, which has a baseFeePerGas of 10000000000"). The set value is a floor, so the
 * cap covers the next block whether or not the node's pending block reflects the set base fee.
 */
export async function forkSendFees(
    provider: { send(method: string, params: unknown[]): Promise<unknown> },
    setNextBaseFee: bigint = 0n,
): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const next = await nextBlockBaseFee(provider);
    const base = next > setNextBaseFee ? next : setNextBaseFee;
    return { maxFeePerGas: 2n * base + FORK_DEFAULT_PRIORITY_FEE, maxPriorityFeePerGas: FORK_DEFAULT_PRIORITY_FEE };
}

/**
 * The impersonated signer: a JsonRpcSigner (see impersonate) whose sends that name no fee field get
 * one from the pinned state (replayFeeFields with no fees, on nextBlockBaseFee), instead of leaving
 * the fee for the node to fill in. A send that names any fee field is sent unchanged.
 */
class ForkImpersonatedSigner extends ethers.JsonRpcSigner {
    override async sendUncheckedTransaction(tx: ethers.TransactionRequest): Promise<string> {
        if (tx.gasPrice == null && tx.maxFeePerGas == null && tx.maxPriorityFeePerGas == null) {
            const fee = replayFeeFields(null, await nextBlockBaseFee(this.provider));
            return super.sendUncheckedTransaction({ ...tx, ...fee.fields });
        }
        return super.sendUncheckedTransaction(tx);
    }
}

export async function stopImpersonating(provider: ethers.JsonRpcProvider, address: string): Promise<void> {
    await provider.send('hardhat_stopImpersonatingAccount', [address]);
}

/** floor = quote × (10000 − bps) / 10000, bigint, rounded down, never above the quote (D-28). */
export function floorFromQuote(quote: bigint, slippageBps: bigint): bigint {
    if (slippageBps < 0n || slippageBps > 10000n) throw new Error(`floorFromQuote: slippage ${slippageBps} bps out of range`);
    return (quote * (10000n - slippageBps)) / 10000n;
}

/**
 * A deadline an hour ahead of both the fork's latest block time and the wall clock: Hardhat may stamp
 * a new block on a fork pinned at an old block with the current time, so a deadline from the old
 * block's time alone would already have passed.
 */
export async function deadlineFrom(provider: ethers.JsonRpcProvider): Promise<bigint> {
    const block = await provider.getBlock('latest');
    return BigInt(Math.max(block?.timestamp ?? 0, Math.floor(Date.now() / 1000)) + 3600);
}

/** The FakeToken artifact the fork globalSetup compiles into contracts/artifacts/ (npx hardhat compile, cwd contracts/). */
function fakeTokenArtifact(): { abi: ethers.InterfaceAbi; bytecode: string } {
    const p = path.join(REPO_ROOT, 'contracts', 'artifacts', 'contracts', 'FakeToken.sol', 'FakeToken.json');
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
    await ((await weth.getFunction('deposit')({ value: wethAmount })) as ethers.ContractTransactionResponse).wait();
    await ((await weth.getFunction('approve')(V3_NPM, ethers.MaxUint256)) as ethers.ContractTransactionResponse).wait();
    const tok = new ethers.Contract(token, ERC20_RW_ABI, wallet);
    await ((await tok.getFunction('approve')(V3_NPM, ethers.MaxUint256)) as ethers.ContractTransactionResponse).wait();
    const [token0, token1] = token.toLowerCase() < WETH.toLowerCase() ? [token, WETH] : [WETH, token];
    const npm = new ethers.Contract(V3_NPM, V3_NPM_ABI, wallet);
    await ((await npm.getFunction('createAndInitializePoolIfNecessary')(token0, token1, fee, 1n << 96n)) as ethers.ContractTransactionResponse).wait();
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
    await ((await npm.getFunction('mint')(params)) as ethers.ContractTransactionResponse).wait();
    return { pool, token0, token1, tokenId: minted[0], liquidity: minted[1] };
}

/** Read a fixture under test/fork/fixtures (relative path). */
export function fixtureFile(rel: string): string {
    return path.join(FIXTURES, ...rel.split('/'));
}

// ---------------------------------------------------------------------------
// Replays and trades on the local fork (shared by the OD-14, UFV-06, UFV-09 and D-34 checks)
// ---------------------------------------------------------------------------

/** A transaction mined ahead of a replayed one in the same block (`to` null for a contract creation). */
export interface PrefixTx {
    hash: string;
    from: string;
    to: string | null;
    data: string;
    value: bigint;
    gasLimit: bigint;
    /** Its own mined fee fields (replayFeeFields sends them when they cover the next base fee). */
    fees: TxFees;
}

/** A historical transaction as the local fork returns it (the fork must be pinned at or after its block). */
export interface RemoteTx {
    hash: string;
    from: string;
    to: string;
    data: string;
    value: bigint;
    gasLimit: bigint;
    /** Its own mined fee fields (replayFeeFields sends them when they cover the next base fee). */
    fees: TxFees;
    blockNumber: number;
    blockTimestamp: number;
    /** Its position in its block. */
    index: number;
    /** Every transaction mined ahead of it in its own block, in block order (the block-prefix replay), or null when the block could not be read in full. */
    blockPrefix: PrefixTx[] | null;
    /** Why blockPrefix is null (safeReason of the block read), else null. */
    blockPrefixUnavailable: string | null;
    logs: { address: string; topics: string[]; data: string; index: number }[];
}

/** The transactions of a block mined ahead of position `index`, in block order. */
export function blockPrefixOf(
    txs: readonly {
        index: number;
        hash: string;
        from: string;
        to: string | null;
        data: string;
        value: bigint;
        gasLimit: bigint;
        type?: number | null;
        gasPrice?: bigint | null;
        maxFeePerGas?: bigint | null;
        maxPriorityFeePerGas?: bigint | null;
    }[],
    index: number,
): PrefixTx[] {
    return txs
        .filter((t) => t.index < index)
        .sort((a, b) => a.index - b.index)
        .map((t) => ({
            hash: t.hash,
            from: ethers.getAddress(t.from),
            to: t.to ? ethers.getAddress(t.to) : null,
            data: t.data,
            value: t.value,
            gasLimit: t.gasLimit,
            fees: txFeesOf(t),
        }));
}

/**
 * Read a mined mainnet transaction, its block timestamp, its receipt logs and the transactions mined
 * ahead of it in its block through the local node. Call it while the fork is pinned at (or after)
 * the transaction's block; the node fetches it from the archive itself. Throws by name when the node
 * does not have it.
 */
export async function readRemoteTx(provider: ethers.JsonRpcProvider, hash: string, label: string): Promise<RemoteTx> {
    const tx = await provider.getTransaction(hash);
    const receipt = await provider.getTransactionReceipt(hash);
    if (!tx || !receipt || tx.blockNumber === null || !tx.to)
        throw new Error(`${label}: the local fork has no mined transaction ${hash} (pin at or after its block first)`);
    const block = await provider.getBlock(tx.blockNumber);
    if (!block) throw new Error(`${label}: the local fork has no block ${tx.blockNumber}`);
    // The earlier transactions of the block, for the block-prefix replay only: a failure to read them
    // is recorded and leaves the exact and zero-minimum replays as they were.
    let blockPrefix: PrefixTx[] | null = null;
    let blockPrefixUnavailable: string | null = null;
    try {
        const full = await provider.getBlock(tx.blockNumber, true);
        const mined = full?.prefetchedTransactions ?? [];
        if (!full || mined.length !== full.transactions.length)
            throw new Error(`block ${tx.blockNumber} came back without its full transactions (${mined.length} of ${full?.transactions.length ?? '?'})`);
        blockPrefix = blockPrefixOf(
            mined.map((t) => ({
                index: t.index,
                hash: t.hash,
                from: t.from,
                to: t.to,
                data: t.data,
                value: t.value,
                gasLimit: t.gasLimit,
                type: t.type,
                gasPrice: t.gasPrice,
                maxFeePerGas: t.maxFeePerGas,
                maxPriorityFeePerGas: t.maxPriorityFeePerGas,
            })),
            receipt.index,
        );
    } catch (err) {
        blockPrefixUnavailable = safeReason(err);
    }
    return {
        hash,
        from: ethers.getAddress(tx.from),
        to: ethers.getAddress(tx.to),
        data: tx.data,
        value: tx.value,
        gasLimit: tx.gasLimit,
        fees: txFeesOf(tx),
        blockNumber: tx.blockNumber,
        blockTimestamp: block.timestamp,
        index: receipt.index,
        blockPrefix,
        blockPrefixUnavailable,
        logs: receipt.logs.map((l) => ({ address: ethers.getAddress(l.address), topics: [...l.topics], data: l.data, index: l.index })),
    };
}

/** The timestamp of `blockNumber` on the local fork. */
export async function blockTimestamp(provider: ethers.JsonRpcProvider, blockNumber: number): Promise<number> {
    const b = await provider.getBlock(blockNumber);
    if (!b) throw new Error(`no block ${blockNumber} on the local fork`);
    return b.timestamp;
}

/** Fix the next block's timestamp, so a replay is deterministic and an old deadline still holds. */
export async function setNextTimestamp(provider: ethers.JsonRpcProvider, ts: number): Promise<void> {
    await provider.send('evm_setNextBlockTimestamp', [ethers.toQuantity(ts)]);
}

const V2_REMOVE_IFACE = new ethers.Interface([
    'function removeLiquidity(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline)',
    'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
    'function removeLiquidityETHSupportingFeeOnTransferTokens(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
    'function removeLiquidityWithPermit(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
    'function removeLiquidityETHWithPermit(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
    'function removeLiquidityETHWithPermitSupportingFeeOnTransferTokens(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
]);

/** The same V2 router removal with its minimum amounts set to 0, or null if the calldata is not one. */
export function zeroV2RemovalMins(data: string): string | null {
    let parsed: ethers.TransactionDescription | null = null;
    try {
        parsed = V2_REMOVE_IFACE.parseTransaction({ data });
    } catch {
        return null;
    }
    if (!parsed) return null;
    const p = parsed;
    const args = p.fragment.inputs.map((input, i): unknown => (/^amount.*Min$/.test(input.name) ? 0n : p.args[i]));
    return V2_REMOVE_IFACE.encodeFunctionData(p.fragment, args);
}

const V3_NPM_REMOVE_IFACE = new ethers.Interface([
    'function multicall(bytes[] data) payable returns (bytes[] results)',
    'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)',
    'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
    'function sweepToken(address token, uint256 amountMinimum, address recipient) payable',
]);

/** One NonfungiblePositionManager call with its minimum amounts set to 0, or null if it holds none. */
function zeroV3CallMins(data: string): string | null {
    let parsed: ethers.TransactionDescription | null = null;
    try {
        parsed = V3_NPM_REMOVE_IFACE.parseTransaction({ data });
    } catch {
        return null;
    }
    if (!parsed) return null;
    const p = parsed;
    if (p.name === 'decreaseLiquidity') {
        const q = p.args[0] as { tokenId: bigint; liquidity: bigint; amount0Min: bigint; amount1Min: bigint; deadline: bigint };
        if (q.amount0Min === 0n && q.amount1Min === 0n) return null;
        return V3_NPM_REMOVE_IFACE.encodeFunctionData('decreaseLiquidity', [
            { tokenId: q.tokenId, liquidity: q.liquidity, amount0Min: 0n, amount1Min: 0n, deadline: q.deadline },
        ]);
    }
    if (p.name === 'unwrapWETH9') return p.args[0] === 0n ? null : V3_NPM_REMOVE_IFACE.encodeFunctionData('unwrapWETH9', [0n, p.args[1]]);
    if (p.name === 'sweepToken') return p.args[1] === 0n ? null : V3_NPM_REMOVE_IFACE.encodeFunctionData('sweepToken', [p.args[0], 0n, p.args[2]]);
    return null;
}

/**
 * The same V3 NonfungiblePositionManager removal (a decreaseLiquidity call, or a multicall holding
 * one, with its collect, unwrapWETH9 and sweepToken legs) with every minimum amount set to 0:
 * decreaseLiquidity amount0Min and amount1Min, unwrapWETH9 and sweepToken amountMinimum. The
 * liquidity, the token id, the recipients and every other call stay byte-identical. Null if the
 * calldata is not such a removal or already has no non-zero minimum.
 */
export function zeroV3RemovalMins(data: string): string | null {
    let parsed: ethers.TransactionDescription | null = null;
    try {
        parsed = V3_NPM_REMOVE_IFACE.parseTransaction({ data });
    } catch {
        return null;
    }
    if (!parsed) return null;
    if (parsed.name !== 'multicall') return zeroV3CallMins(data);
    const inner = [...(parsed.args[0] as string[])];
    if (
        !inner.some((c) => {
            try {
                return V3_NPM_REMOVE_IFACE.parseTransaction({ data: c })?.name === 'decreaseLiquidity';
            } catch {
                return false;
            }
        })
    )
        return null;
    let changed = false;
    const out = inner.map((c) => {
        const z = zeroV3CallMins(c);
        if (z === null) return c;
        changed = true;
        return z;
    });
    return readNow(() => changed) ? V3_NPM_REMOVE_IFACE.encodeFunctionData('multicall', [out]) : null;
}

/**
 * The next block's timestamp for a replay attempt: the original transaction's own timestamp, unless
 * the fork has already mined a block at or after it (a first attempt that reverted is mined in a
 * block too), then one second after the latest block. Hardhat refuses a next-block timestamp lower
 * than the latest block's, so a fallback attempt at the original timestamp could not be sent.
 */
export function replayTimestamp(originalTs: number, latestTs: number): number {
    return Math.max(originalTs, latestTs + 1);
}

/**
 * Block timestamps for a block-prefix replay: `count` earlier transactions, one block each, then the
 * replayed transaction. They end at the original timestamp when there is room after the latest block
 * (Hardhat mines one transaction per block and needs strictly increasing timestamps), else they start
 * one second after the latest block. With count 0 the replay gets replayTimestamp(originalTs, latestTs).
 */
export function prefixTimestamps(count: number, originalTs: number, latestTs: number): { prefix: number[]; replay: number } {
    const start = Math.max(latestTs + 1, originalTs - count);
    return { prefix: Array.from({ length: count }, (_, i) => start + i), replay: start + count };
}

type ReplayMode = 'exact' | 'mins-zeroed' | 'block-prefix' | 'block-prefix-mins-zeroed';

export interface ReplayResult {
    receipt: ethers.TransactionReceipt;
    mode: ReplayMode;
    /** The modes tried before the one that executed, each with its revert reason (safeReason). */
    failedAttempts: { mode: ReplayMode; reason: string }[];
    /** The block-prefix replay, when it ran: how many earlier transactions, how many of them reverted, and how many were sent on a raised fee. */
    blockPrefix: { count: number; reverted: number; feesRaised: number } | null;
    /** The fee fields of the executed attempt: the transaction's own ('original') or raised to the next base fee ('raised', replayFeeFields). */
    feeSource: 'original' | 'raised' | 'default';
}

/**
 * Replay `tx` on the local fork from its impersonated sender with the same calldata, in a block with
 * the original timestamp (or one second after the latest block, replayTimestamp). Modes, in order,
 * each tried only when the one before it reverted:
 *   1. exact: the original calldata.
 *   2. mins-zeroed (`zeroMinsFallback`): a V2 router removal or a V3 NonfungiblePositionManager
 *      removal re-sent with its minimum amounts set to 0 (zeroV2RemovalMins, zeroV3RemovalMins),
 *      for a removal whose minimums no longer hold because the test traded the pool first.
 *   3. block-prefix, then block-prefix-mins-zeroed (`blockPrefixFallback`, when the block has
 *      earlier transactions): the fork goes back to the state it had when replayTx was called
 *      (evm_snapshot / evm_revert, so the failed attempts leave nothing behind), every transaction
 *      mined ahead of `tx` in its own block is replayed from its own impersonated sender in block
 *      order (a reverting one is counted, not fatal), then `tx` exactly, then with zero minimums.
 *      A pin at the block before ends there, without those earlier transactions; added by the 24-04
 *      repair route after the operator's second run, where UFV-06's HORSE removal reverted at
 *      forkBlockNumber with its exact calldata and with zero minimums.
 * Every attempt and every earlier transaction is sent with its own mined fee fields when they cover the
 * next block's base fee, else with them raised to it (replayFeeFields on nextBlockBaseFee), never with
 * a fee left for the node to fill in: the node's filled-in fee right after a pin was below the pinned
 * base fee, so it refused every one of them before it ran (24-04 repair route, third round, the
 * operator's second run once the node's own reasons were recorded).
 * Throws with every mode's reason when all of them revert. The executed mode, the reasons of the
 * modes before it and the prefix counts are returned for the record.
 */
export async function replayTx(
    provider: ethers.JsonRpcProvider,
    tx: RemoteTx,
    opts: { zeroMinsFallback?: boolean; blockPrefixFallback?: boolean } = {},
): Promise<ReplayResult> {
    const prefixTxs = tx.blockPrefix ?? [];
    const usePrefix = opts.blockPrefixFallback === true && prefixTxs.length > 0;
    const snapshot = usePrefix ? await evmSnapshot(provider) : null;
    const zeroed = opts.zeroMinsFallback ? (zeroV2RemovalMins(tx.data) ?? zeroV3RemovalMins(tx.data)) : null;
    const failedAttempts: { mode: ReplayMode; reason: string }[] = [];
    const impersonated = new Set<string>([tx.from]);
    let blockPrefix: { count: number; reverted: number; feesRaised: number } | null = null;
    const attempt = async (mode: ReplayMode, data: string): Promise<ReplayResult | null> => {
        const signer = await impersonate(provider, tx.from);
        const latest = await provider.getBlock('latest');
        await setNextTimestamp(provider, replayTimestamp(tx.blockTimestamp, latest?.timestamp ?? 0));
        const fee = replayFeeFields(tx.fees, await nextBlockBaseFee(provider));
        const r = await sendAndWait(() => signer.sendTransaction({ to: tx.to, data, value: tx.value, gasLimit: tx.gasLimit + 300_000n, ...fee.fields }));
        if (!r.reverted && r.receipt) return { receipt: r.receipt, mode, failedAttempts: [...failedAttempts], blockPrefix, feeSource: fee.source };
        failedAttempts.push({ mode, reason: r.reason ?? 'status 0' });
        return null;
    };
    try {
        const exact = await attempt('exact', tx.data);
        if (exact) return exact;
        if (zeroed) {
            const z = await attempt('mins-zeroed', zeroed);
            if (z) return z;
        }
        if (snapshot !== null) {
            await evmRevert(provider, snapshot);
            const latest = await provider.getBlock('latest');
            const times = prefixTimestamps(prefixTxs.length, tx.blockTimestamp, latest?.timestamp ?? 0);
            let reverted = 0;
            let feesRaised = 0;
            for (const [i, p] of prefixTxs.entries()) {
                await provider.send('hardhat_impersonateAccount', [p.from]);
                impersonated.add(p.from);
                await setNextTimestamp(provider, must(times.prefix[i], `the timestamp of block prefix transaction ${String(i)}`));
                const fee = replayFeeFields(p.fees, await nextBlockBaseFee(provider));
                if (fee.source !== 'original') feesRaised++;
                // Only top up a sender that could not pay for its own transaction here; a real balance is kept.
                const need = p.value + p.gasLimit * maxFeeOf(fee.fields);
                if ((await provider.getBalance(p.from)) < need) await provider.send('hardhat_setBalance', [p.from, ethers.toQuantity(need)]);
                const s = new ethers.JsonRpcSigner(provider, p.from);
                const r = await sendAndWait(() =>
                    s.sendTransaction(
                        p.to === null
                            ? { data: p.data, value: p.value, gasLimit: p.gasLimit, ...fee.fields }
                            : { to: p.to, data: p.data, value: p.value, gasLimit: p.gasLimit, ...fee.fields },
                    ),
                );
                if (r.reverted) reverted++;
            }
            blockPrefix = { count: prefixTxs.length, reverted, feesRaised };
            const bp = await attempt('block-prefix', tx.data);
            if (bp) return bp;
            if (zeroed) {
                const bz = await attempt('block-prefix-mins-zeroed', zeroed);
                if (bz) return bz;
            }
        }
        const notes = [
            !opts.zeroMinsFallback || zeroed ? null : 'no minimum amount to zero in its calldata',
            !opts.blockPrefixFallback
                ? null
                : usePrefix
                  ? `block prefix of ${prefixTxs.length} replayed, ${blockPrefix?.reverted ?? 0} of them reverted`
                  : tx.blockPrefix === null
                    ? `block prefix unavailable: ${tx.blockPrefixUnavailable ?? 'unknown'}`
                    : 'no earlier transaction in its block',
        ].filter((n): n is string => n !== null);
        throw new Error(
            `replay of ${tx.hash} reverted in every mode: ${failedAttempts.map((f) => `${f.mode} (${f.reason})`).join(', ')}${notes.length ? ` [${notes.join('; ')}]` : ''}`,
        );
    } finally {
        for (const a of impersonated) await stopImpersonating(provider, a);
    }
}

/** ETH received by `wallet` in `receipt`: the balance change plus the gas the wallet paid. */
async function ethReceived(provider: ethers.JsonRpcProvider, wallet: string, before: bigint, receipt: ethers.TransactionReceipt): Promise<bigint> {
    const after = await provider.getBalance(wallet, receipt.blockNumber);
    return after - before + receipt.gasUsed * receipt.gasPrice;
}

export async function evmSnapshot(provider: ethers.JsonRpcProvider): Promise<string> {
    return (await provider.send('evm_snapshot', [])) as string;
}

export async function evmRevert(provider: ethers.JsonRpcProvider, id: string): Promise<void> {
    const ok: unknown = await provider.send('evm_revert', [id]);
    if (ok !== true) throw new Error(`evm_revert ${id} failed`);
}

/** Buy `token` with `ethIn` through the V2 router (fee-on-transfer-safe variant, no minimum). Returns the tokens received. */
export async function v2Buy(
    wallet: ethers.Wallet,
    token: string,
    ethIn: bigint,
    label: string,
    /** Explicit fee fields for the buy (forkSendFees); without them ethers prices it (the 24-04 callers). */
    fees?: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): Promise<bigint> {
    const provider = wallet.provider as ethers.JsonRpcProvider;
    const router = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, wallet);
    const erc = new ethers.Contract(token, ERC20_RW_ABI, wallet);
    const before = (await erc.getFunction('balanceOf')(wallet.address)) as bigint;
    const deadline = await deadlineFrom(provider);
    const r = await sendAndWait(
        () =>
            router.getFunction('swapExactETHForTokensSupportingFeeOnTransferTokens')(0n, [WETH, token], wallet.address, deadline, {
                value: ethIn,
                gasLimit: 1_500_000n,
                ...(fees ?? {}),
            }) as Promise<ethers.TransactionResponse>,
    );
    if (r.reverted) throw new Error(`${label}: the V2 buy reverted: ${r.reason ?? 'status 0'}`);
    const got = ((await erc.getFunction('balanceOf')(wallet.address)) as bigint) - before;
    if (got <= 0n) throw new Error(`${label}: the V2 buy delivered no tokens`);
    return got;
}

/** Approve `spender` for the wallet's `token` (max). */
export async function approveMax(wallet: ethers.Wallet, token: string, spender: string, label: string): Promise<void> {
    const erc = new ethers.Contract(token, ERC20_RW_ABI, wallet);
    const r = await sendAndWait(() => erc.getFunction('approve')(spender, ethers.MaxUint256) as Promise<ethers.TransactionResponse>);
    if (r.reverted) throw new Error(`${label}: approve reverted: ${r.reason ?? 'status 0'}`);
}

/**
 * Give `holder` a balance of `amount` of `token` by writing it into the token's balance mapping
 * (Solidity layout: keccak256(abi.encode(holder, slot)) for slot 0..maxSlot-1), probing each slot and
 * restoring every wrongly probed word. No transfer runs and no pool or pair is touched, so a token's
 * transfer rules (a holding limit on transfers out of its pair) and the pool's price are unaffected.
 * The probe is the one test/fork/realLaunchReplay.fork.test.ts seedTokenBalance uses on PEPE (its
 * copy is private to that file). Returns the slot; throws by name when none matched.
 */
export async function seedTokenBalance(provider: ethers.JsonRpcProvider, token: string, holder: string, amount: bigint, maxSlot = 20): Promise<number> {
    const erc = new ethers.Contract(token, ERC20_RW_ABI, provider);
    const word = ethers.toBeHex(amount, 32);
    for (let i = 0; i < maxSlot; i++) {
        const slot = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [holder, i]));
        const original = (await provider.send('eth_getStorageAt', [token, slot, 'latest'])) as string;
        await provider.send('hardhat_setStorageAt', [token, slot, word]);
        if (((await erc.getFunction('balanceOf')(holder)) as bigint) === amount) return i;
        await provider.send('hardhat_setStorageAt', [token, slot, original]);
    }
    throw new Error(`seedTokenBalance: no balance slot found for ${token} in slots 0..${maxSlot - 1}`);
}

/** A V2 sell of `amount` for ETH with `minOut`, plain or fee-on-transfer-safe; never throws on a revert. */
export async function v2Sell(
    wallet: ethers.Wallet,
    token: string,
    amount: bigint,
    minOut: bigint,
    variant: 'plain' | 'supporting',
): Promise<{ reverted: boolean; reason: string | null; proceedsWei: bigint | null }> {
    const provider = wallet.provider as ethers.JsonRpcProvider;
    const router = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, wallet);
    const fn = variant === 'plain' ? 'swapExactTokensForETH' : 'swapExactTokensForETHSupportingFeeOnTransferTokens';
    const before = await provider.getBalance(wallet.address);
    const deadline = await deadlineFrom(provider);
    const r = await sendAndWait(
        () => router.getFunction(fn)(amount, minOut, [token, WETH], wallet.address, deadline, { gasLimit: 1_500_000n }) as Promise<ethers.TransactionResponse>,
    );
    return {
        reverted: r.reverted,
        reason: r.reason,
        proceedsWei: r.receipt && !r.reverted ? await ethReceived(provider, wallet.address, before, r.receipt) : null,
    };
}

/** getAmountsOut(amount, [token, WETH]) on the V2 router, or null if it reverts. */
export async function v2QuoteSell(provider: ethers.JsonRpcProvider, token: string, amount: bigint): Promise<bigint | null> {
    const router = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, provider);
    try {
        const a = (await router.getFunction('getAmountsOut')(amount, [token, WETH])) as bigint[];
        // A quote without its WETH output is no quote (the null this function returns for a failed quote).
        return must(a[1], 'the WETH output of getAmountsOut');
    } catch {
        return null;
    }
}

/** eth_getLogs through the local fork over [from, to] in chunks; a refused range shrinks the chunk down to 10 blocks. */
export async function getLogsChunked(
    provider: ethers.JsonRpcProvider,
    filter: { address?: string; topics?: (string | null)[] },
    from: number,
    to: number,
    chunk = 2000,
): Promise<ethers.Log[]> {
    const out: ethers.Log[] = [];
    let size = chunk;
    let start = from;
    while (start <= to) {
        const end = Math.min(to, start + size - 1);
        try {
            out.push(...(await provider.getLogs({ ...filter, fromBlock: start, toBlock: end })));
            start = end + 1;
        } catch (err) {
            if (size > 10) {
                size = Math.max(10, Math.floor(size / 4));
                continue;
            }
            throw new Error(`eth_getLogs ${start}..${end} failed through the local fork: ${safeReason(err)}`);
        }
    }
    return out;
}

/** QuoterV2 quoteExactInputSingle (amountOut only), or null if it reverts. */
export async function v3QuoteExactIn(
    provider: ethers.JsonRpcProvider,
    tokenIn: string,
    tokenOut: string,
    fee: number,
    amountIn: bigint,
): Promise<bigint | null> {
    const q = new ethers.Contract(V3_QUOTER_V2, V3_QUOTER_V2_RW_ABI, provider);
    try {
        const r = (await q.getFunction('quoteExactInputSingle').staticCall({ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n })) as [
            bigint,
            bigint,
            bigint,
            bigint,
        ];
        return r[0];
    } catch {
        return null;
    }
}

/** sqrtPriceX96 → the price of `token` in WETH raw units (WETH wei per raw token unit), as a float. */
export function v3TokenPriceInWeth(sqrtPriceX96: bigint, tokenIsToken0: boolean): number {
    const s = Number(sqrtPriceX96) / 2 ** 96;
    const p10 = s * s; // token1 per token0 (raw)
    return tokenIsToken0 ? p10 : 1 / p10;
}

/** The sqrtPriceX96 at which `token`'s WETH price is `ratio` × today's (ratio < 1 is a drop). */
export function v3TargetSqrtPrice(sqrtPriceX96: bigint, tokenIsToken0: boolean, ratio: number): bigint {
    const scale = 1_000_000_000n;
    const f = BigInt(Math.round(Math.sqrt(ratio) * 1e9));
    return tokenIsToken0 ? (sqrtPriceX96 * f) / scale : (sqrtPriceX96 * scale) / f;
}
