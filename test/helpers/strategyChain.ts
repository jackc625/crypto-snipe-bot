// test/helpers/strategyChain.ts
// Plan 24-12 (AUD-TX-007, OD-55, D-17): every MEV strategy prices with its chain's configured fee
// market and gas settings (src/utils/mevStrategies/types.ts StrategyChainConfig), which
// createMevStrategy passes from the chain registry. Tests that build a strategy directly pass the
// same settings the chain templates in src/chainRegistry.ts hold (gas.type and gas.maxGasLimit).
import { vi } from 'vitest';
import type { StrategyChainConfig } from '../../src/utils/mevStrategies/types';

export const STRATEGY_CHAIN: Record<'eth' | 'bsc' | 'base' | 'arb', StrategyChainConfig> = {
    eth: { name: 'eth', gas: { type: 'eip1559', maxGasLimit: 300_000n } },
    bsc: { name: 'bsc', gas: { type: 'legacy', maxGasLimit: 500_000n } },
    base: { name: 'base', gas: { type: 'eip1559', maxGasLimit: 500_000n } },
    arb: { name: 'arb', gas: { type: 'eip1559', maxGasLimit: 1_000_000n } },
};

/** The Base GasPriceOracle predeploy (src/utils/mevStrategies/reconciliation.ts L1_FEE_ORACLES). */
export const BASE_L1_FEE_ORACLE = '0x420000000000000000000000000000000000000F';

/**
 * Plan 24-12 (AUD-TX-021, OD-55, D-17): on Base every strategy reads the exit's L1 data fee from the
 * GasPriceOracle (getL1Fee(bytes), through provider.call) before it prices a send. A provider `call`
 * mock that answers that read with `l1FeeWei` (default 0: the test is not about the L1 fee) and
 * passes every other call to `inner`.
 */
export function withL1FeeOracle(inner: (tx: { to?: string | null; data?: string | null }) => Promise<string>, l1FeeWei = 0n) {
    return vi.fn(async (tx: { to?: string | null; data?: string | null }) =>
        String(tx?.to ?? '').toLowerCase() === BASE_L1_FEE_ORACLE.toLowerCase() ? '0x' + l1FeeWei.toString(16).padStart(64, '0') : inner(tx),
    );
}
