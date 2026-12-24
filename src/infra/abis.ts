// src/infra/abis.ts
// Centralized ABI definitions -- all inline ABI arrays consolidated here.
// Every module that creates Contract instances should import ABIs from this file.
// Plan 28-05 (QUAL-03, D-04): every array is `as const`, so readContract (src/infra/contractRead.ts) takes
// each read's result type from this text through abitype. Struct parameters are written `(...) params`
// without the `tuple` keyword (abitype parses only that form); ethers reads both forms as the same
// function, so the selector and the encoded call do not change.

// -- Factory --
export const FACTORY_ABI = [
    'event PairCreated(address indexed token0, address indexed token1, address pair, uint)',
    'function getPair(address tokenA, address tokenB) external view returns (address pair)',
] as const;

// -- Router --
export const ROUTER_ABI = [
    'function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) payable returns (uint[] memory)',
    'function getAmountsOut(uint amountIn, address[] calldata path) view returns (uint[] memory)',
    'function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) returns (uint[] memory)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline)',
    // BUY-side fee-on-transfer-safe variant (Phase 21.3, STOP-THE-LINE-05-B): the
    // inverse of the sell FoT fn above — payable (ETH sent as value), NO return
    // array (FoT variants return nothing), no approve needed for a buy. Consumed by
    // the deliberate public buy path (plan 21.3-03).
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin, address[] path, address to, uint deadline) payable',
] as const;

// -- ERC20 --
export const ERC20_ABI = [
    'function name() view returns (string)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function balanceOf(address) view returns (uint)',
    'function approve(address spender, uint amount) public returns (bool)',
    'function allowance(address owner, address spender) view returns (uint256)',
    'function tradingEnabled() view returns (bool)',
] as const;

// -- Pair --
export const PAIR_ABI = [
    'function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
    'function token0() external view returns (address)',
    'function token1() external view returns (address)',
    'function balanceOf(address owner) view returns (uint256)',
    'function totalSupply() view returns (uint256)',
] as const;

// -- Token limits (optional methods on some tokens) --
export const TOKEN_LIMITS_ABI = [
    'function totalSupply() view returns (uint256)',
    'function maxWalletAmount() view returns (uint256)',
    'function maxWallet() view returns (uint256)',
    'function maxTxAmount() view returns (uint256)',
    'function maxTransactionAmount() view returns (uint256)',
] as const;

// -- V3 Factory --
export const V3_FACTORY_ABI = [
    'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
    'function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)',
] as const;

// -- V3 Pool --
export const V3_POOL_ABI = [
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
    // feeProtocol is a uint8 in Uniswap V3 and a uint32 in PancakeSwap V3 (pools there hold values above 255), so it is
    // declared as the wider one: the raw-answer check (contractRead.ts, OD-20) refuses a value above its declared type.
    'function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint32 feeProtocol, bool unlocked)',
    'function liquidity() external view returns (uint128)',
] as const;

// -- V3 SwapRouter02 (no deadline in struct -- deadline via multicall wrapper) --
export const V3_SWAP_ROUTER_ABI = [
    'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) external payable returns (uint256 amountOut)',
    'function multicall(uint256 deadline, bytes[] data) external payable returns (bytes[] memory)',
    // Plan 24-11 Task 5 (AUD-BUY-033, D-52; UFV-08): PeripheryPayments.refundETH, the last call of a
    // V3 buy's multicall, returns the ETH the swap did not spend to the sender.
    'function refundETH() external payable',
] as const;

// -- V3 QuoterV2 --
export const V3_QUOTER_V2_ABI = [
    'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
    // Plan 24-11 Task 6 (AUD-BUY-015): the V3 depth gate's exact-output quote (QuoterV2 reverts when
    // the pool cannot pay the whole output and no price limit is set).
    'function quoteExactOutputSingle((address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) external returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
] as const;

// -- WETH (Withdrawal for V2 sells, Transfer for V3 sells) --
export const WETH_ABI = [
    'event Withdrawal(address indexed src, uint256 wad)',
    'event Transfer(address indexed from, address indexed to, uint256 value)',
] as const;
