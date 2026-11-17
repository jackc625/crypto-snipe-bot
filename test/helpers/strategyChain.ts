// test/helpers/strategyChain.ts
// Plan 24-12 (AUD-TX-007, OD-55, D-17): every MEV strategy prices with its chain's configured fee
// market and gas settings (src/utils/mevStrategies/types.ts StrategyChainConfig), which
// createMevStrategy passes from the chain registry. Tests that build a strategy directly pass the
// same settings the chain templates in src/chainRegistry.ts hold (gas.type and gas.maxGasLimit).
import type { StrategyChainConfig } from '../../src/utils/mevStrategies/types';

export const STRATEGY_CHAIN: Record<'eth' | 'bsc' | 'base' | 'arb', StrategyChainConfig> = {
    eth: { name: 'eth', gas: { type: 'eip1559', maxGasLimit: 300_000n } },
    bsc: { name: 'bsc', gas: { type: 'legacy', maxGasLimit: 500_000n } },
    base: { name: 'base', gas: { type: 'eip1559', maxGasLimit: 500_000n } },
    arb: { name: 'arb', gas: { type: 'eip1559', maxGasLimit: 1_000_000n } },
};
