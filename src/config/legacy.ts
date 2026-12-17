// src/config.ts
import { logger } from '../infra/logger.ts';
import { readEnvNumber, resolveEthRpcUrl, trailingRangeProblem } from './envNumber.ts';
import './requiredEnv.ts';

// Legacy single-chain RPC map -- being replaced by ChainConfig in chainRegistry.ts.
// Plan 27-17 (AC-28, OD-63, AUD-DB-011): the eth URL through the one resolver (ETH_RPC_URL, else its
// alias ALCHEMY_URL); assumed set, as the non-null assertion it replaces assumed.
export const rpc = {
    sepolia: resolveEthRpcUrl() as string,
    mainnet: resolveEthRpcUrl() as string,
    bsc: process.env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org/',
};

export type SupportedNetwork = keyof typeof rpc;

// --- Network Validation ---
const networkInput = (process.env.NETWORK || 'sepolia').toLowerCase();
const validNetworks = Object.keys(rpc);
if (!validNetworks.includes(networkInput)) {
    logger.fatal({ network: networkInput, validNetworks }, 'Unsupported network');
    process.exit(1);
}
// --- End Network Validation ---

/**
 * Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): TRAILING_MAX_PCT through the parser, and the
 * one cross-key rule of the trailing trio: the minimum may not exceed the maximum (the effective
 * percentage is clamped into [min, max], which has no meaning when min is above max). Throws an
 * Error naming both keys, so the load, and the boot, refuses.
 */
function trailingMaxChecked(): number {
    const min = readEnvNumber('TRAILING_MIN_PCT');
    const max = readEnvNumber('TRAILING_MAX_PCT');
    const problem = trailingRangeProblem(min, max);
    if (problem !== null) throw new Error(problem);
    return max;
}

// Legacy single-chain CONFIG -- being replaced by ChainConfig in chainRegistry.ts.
// Kept intact for backward compatibility during incremental migration.
export const CONFIG = {
    network: networkInput as SupportedNetwork,
    rpc,
    walletPrivateKey: process.env.PRIVATE_KEY!,

    // Legacy ETH mainnet Uniswap V2 addresses (matches chainRegistry eth template) and the legacy
    // snipe amount. No src/ or scripts/ code reads these four fields since 25-14 deleted pair
    // discovery, the legacy token-safety functions and scripts/addLiquidity.ts; they remain because
    // the env golden-master recording (test/realpath/recordings/env/_baseline.json) holds CONFIG's
    // values and AUD-BUY-007's precondition reads two of them (25-REVIEW IN-06). The multi-chain code
    // path uses ChainConfig from chainRegistry.ts.
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',

    snipeAmountETH: '0.01',
    slippage: 0.1,
    slippagePercent: 5,
    gasMultiplier: 1.2,
    gasLimit: 300_000,
    slippageTolerance: 0.1,

    honeypotCheckURL: 'https://api.honeypot.is/v1/TokenInfo/',

    // @deprecated Phase 7 replaces these with exit engine
    // Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the exit settings through the one
    // strict parser (src/utils/envNumber.ts), read once here when this module loads, so a malformed
    // or meaningless value (abc, 0, 100) refuses the load, and the boot, naming the key.
    stopLossPercent: readEnvNumber('STOP_LOSS_PCT'),
    stopLossCheckInterval: 15000,
    autoSellAfterMs: 5 * 60 * 1000,
    takeProfitPercent: 50,
    takeProfitCheckInterval: 15000,

    // --- Exit Strategy (Phase 7) ---
    trailingStopPct: readEnvNumber('TRAILING_STOP_PCT'),
    trailingMinPct: readEnvNumber('TRAILING_MIN_PCT'),
    trailingMaxPct: trailingMaxChecked(),
    partialSellTargets: process.env.PARTIAL_SELL_TARGETS || '',
    exitPollIntervalMs: 5000, // D-04: hardcoded 5s
    urgencyWindowMs: 30 * 60 * 1000, // D-17: hardcoded 30 min
    volatilityBaselineCV: 0.03,
    volatilityMaxSamples: 60, // 5 minutes at 5s polls
    volatilityMinSamples: 12, // 1 minute minimum
};
