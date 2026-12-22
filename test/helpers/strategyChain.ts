// test/helpers/strategyChain.ts
// Plan 24-12 (AUD-TX-007, OD-55, D-17): every MEV strategy prices with its chain's configured fee
// market and gas settings (src/utils/mevStrategies/types.ts StrategyChainConfig), which
// createMevStrategy passes from the chain registry. Tests that build a strategy directly pass the
// same settings the chain templates in src/chainRegistry.ts hold (gas.type and gas.maxGasLimit).
import { vi } from 'vitest';
import type { StrategyChainConfig } from '../../src/submission/mev/types.ts';
import { mayBeMissing } from '../../src/infra/guardReads.ts';

// Plan 24-12 Task 5 (AUD-TX-019): plus the total gas-price ceilings the registry builds from the
// shipped defaults (<PREFIX>_MAX_GAS_PRICE_GWEI, <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI). Task 6
// (AUD-TX-016): plus the shipped tip schedule (<PREFIX>_PRIORITY_FEE_STEP_GWEI and
// <PREFIX>_PRIORITY_FEE_FLOOR_GWEI: ETH 1 / 1, BSC 0.1 / 0.1, Base and Arbitrum 0.01 / 0.01 gwei).
const G = 1_000_000_000n;
export const STRATEGY_CHAIN: Record<'eth' | 'bsc' | 'base' | 'arb', StrategyChainConfig> = {
    eth: {
        name: 'eth',
        gas: {
            type: 'eip1559',
            maxGasLimit: 300_000n,
            maxGasPriceWei: 100n * G,
            antiRugMaxGasPriceWei: 300n * G,
            priorityFeeStepWei: G,
            priorityFeeFloorWei: G,
        },
    },
    bsc: {
        name: 'bsc',
        gas: {
            type: 'legacy',
            maxGasLimit: 500_000n,
            maxGasPriceWei: 20n * G,
            antiRugMaxGasPriceWei: 60n * G,
            priorityFeeStepWei: G / 10n,
            priorityFeeFloorWei: G / 10n,
        },
    },
    base: {
        name: 'base',
        gas: {
            type: 'eip1559',
            maxGasLimit: 500_000n,
            maxGasPriceWei: 5n * G,
            antiRugMaxGasPriceWei: 15n * G,
            priorityFeeStepWei: G / 100n,
            priorityFeeFloorWei: G / 100n,
        },
    },
    arb: {
        name: 'arb',
        gas: {
            type: 'eip1559',
            maxGasLimit: 1_000_000n,
            maxGasPriceWei: 5n * G,
            antiRugMaxGasPriceWei: 15n * G,
            priorityFeeStepWei: G / 100n,
            priorityFeeFloorWei: G / 100n,
        },
    },
};

/**
 * Plan 24-12 Task 5 (AUD-TX-019): total gas-price ceilings far above any fee a mock here reports
 * (100000 / 300000 gwei, the parser's maximum and 3x). For tests whose mock fees are not the chain's
 * real ones (generic ETH-sized fees on a chain named base, bsc or arb) and that are not about the
 * ceiling: the shipped 5 or 20 gwei ceilings would refuse those sends. The ceiling itself is pinned by
 * test/realpath/triage/AUD-TX-019.test.ts and test/unit/mevStrategies/gasPriceCeiling.test.ts.
 */
export const NON_BINDING_GAS_CEILINGS = { maxGasPriceWei: 100_000n * G, antiRugMaxGasPriceWei: 300_000n * G } as const;

/**
 * Plan 24-12 Task 6 (AUD-TX-016): ETH's shipped tip schedule (ETH_PRIORITY_FEE_FLOOR_GWEI and
 * ETH_PRIORITY_FEE_STEP_GWEI, 1 / 1 gwei), for hand-built chain fixtures whose mock fees are
 * ETH-sized and that are not about the tip schedule (attempt n bids floor + n x step, as the single
 * 1-gwei step did before the fix). The schedule itself is pinned by
 * test/realpath/triage/AUD-TX-016.test.ts and test/unit/mevStrategies/inclusionReconciliationConfig.test.ts.
 */
export const ETH_TIP_SCHEDULE = { priorityFeeStepWei: G, priorityFeeFloorWei: G } as const;

/** The chain's strategy settings with NON_BINDING_GAS_CEILINGS. */
export function nonBinding(chain: StrategyChainConfig): StrategyChainConfig {
    return { ...chain, gas: { ...chain.gas, ...NON_BINDING_GAS_CEILINGS } };
}

/** The Base GasPriceOracle predeploy (src/utils/mevStrategies/reconciliation.ts L1_FEE_ORACLES). */
const BASE_L1_FEE_ORACLE = '0x420000000000000000000000000000000000000F';

/**
 * Plan 24-12 (AUD-TX-021, OD-55, D-17): on Base every strategy reads the exit's L1 data fee from the
 * GasPriceOracle (getL1Fee(bytes), through provider.call) before it prices a send. A provider `call`
 * mock that answers that read with `l1FeeWei` (default 0: the test is not about the L1 fee) and
 * passes every other call to `inner`.
 */
export function withL1FeeOracle(inner: (tx: { to?: string | null; data?: string | null }) => Promise<string>, l1FeeWei = 0n) {
    return vi.fn(async (tx: { to?: string | null; data?: string | null }) =>
        (mayBeMissing(tx)?.to ?? '').toLowerCase() === BASE_L1_FEE_ORACLE.toLowerCase() ? '0x' + l1FeeWei.toString(16).padStart(64, '0') : inner(tx),
    );
}
