// test/unit/mevStrategies/gasPriceCeiling.test.ts
// Phase 24 plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): the total gas-price ceiling on the two sends
// the wallet signs itself (the exit's public fallback sell, src/exitEngine.ts, and the deliberate
// public buy, src/bot.ts), through src/utils/mevStrategies/reconciliation.ts publicFeeOverrides: the
// same fee ethers would fill (2 x the latest base fee + the node's priority fee; legacy: the gas
// price), clamped to the leg's ceiling, and refused (logged and alerted naming the knob) when the base
// fee alone is above it. The strategies' sends are covered through the real relay in
// test/realpath/triage/AUD-TX-019.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { STRATEGY_CHAIN } from '../../helpers/strategyChain.ts';
import { GasPriceCeilingError, publicFeeOverrides } from '../../../src/utils/mevStrategies/reconciliation.ts';

const G = 1_000_000_000n;

function provider(opts: { baseFee?: bigint; gasPrice?: bigint; priority?: bigint }) {
    return {
        getBlock: vi.fn(async () => ({ baseFeePerGas: opts.baseFee ?? null })),
        send: vi.fn(async (method: string) => {
            if (method === 'eth_gasPrice') return '0x' + (opts.gasPrice ?? 0n).toString(16);
            throw new Error(`unexpected ${method}`);
        }),
        getFeeData: vi.fn(async () => ({ maxPriorityFeePerGas: opts.priority ?? null, maxFeePerGas: null, gasPrice: null })),
    };
}

function sink() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('publicFeeOverrides: the total gas-price ceiling on the public sends (AUD-TX-019)', () => {
    it('below the ceiling it is the fee ethers would fill: 2 x base + the priority fee (eth, buy)', async () => {
        const fee = await publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: provider({ baseFee: 10n * G, priority: 2n * G }) as never }, 'buy', {
            logSink: sink() as never,
        });
        expect(fee).toEqual({ type: 2, maxFeePerGas: 22n * G, maxPriorityFeePerGas: 2n * G });
    });

    it('2 x base + the priority fee above the ceiling is clamped to it (eth routine sell, base 60 gwei: 122 -> 100)', async () => {
        const fee = await publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: provider({ baseFee: 60n * G, priority: 2n * G }) as never }, 'sell', {
            logSink: sink() as never,
        });
        expect(fee).toEqual({ type: 2, maxFeePerGas: 100n * G, maxPriorityFeePerGas: 2n * G });
    });

    it('a base fee above the routine ceiling refuses the sell, logged and alerted naming ETH_MAX_GAS_PRICE_GWEI; the anti-rug leg is clamped to its own', async () => {
        const log = sink();
        const alert = vi.fn(async () => undefined);
        const p = provider({ baseFee: 200n * G, priority: 2n * G });
        await expect(
            publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: p as never }, 'sell', { alert, logSink: log as never }),
        ).rejects.toBeInstanceOf(GasPriceCeilingError);
        expect(log.error.mock.calls[0][0]).toMatchObject({
            op: 'mev.fee.total-ceiling',
            leg: 'sell',
            knob: 'ETH_MAX_GAS_PRICE_GWEI',
            ceilingWei: (100n * G).toString(),
            priceWei: (200n * G).toString(),
        });
        expect(alert).toHaveBeenCalledTimes(1);
        expect(String((alert.mock.calls[0] as unknown[])[0])).toContain('ETH_MAX_GAS_PRICE_GWEI');
        expect(p.getFeeData).not.toHaveBeenCalled();
        const antiRug = await publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: p as never }, 'antirug-sell', { logSink: sink() as never });
        expect(antiRug).toEqual({ type: 2, maxFeePerGas: 300n * G, maxPriorityFeePerGas: 2n * G });
    });

    it('legacy (bsc): the gas price, refused above the ceiling, and a priority fee above the clamped maxFee never exceeds it', async () => {
        const ok = await publicFeeOverrides({ chain: STRATEGY_CHAIN.bsc, httpProvider: provider({ gasPrice: 3n * G }) as never }, 'buy', {
            logSink: sink() as never,
        });
        expect(ok).toEqual({ type: 0, gasPrice: 3n * G });
        await expect(
            publicFeeOverrides({ chain: STRATEGY_CHAIN.bsc, httpProvider: provider({ gasPrice: 21n * G }) as never }, 'buy', { logSink: sink() as never }),
        ).rejects.toMatchObject({ code: 'GAS_PRICE_ABOVE_CEILING', knob: 'BSC_MAX_GAS_PRICE_GWEI' });
        const tip = await publicFeeOverrides({ chain: STRATEGY_CHAIN.base, httpProvider: provider({ baseFee: 1n * G, priority: 9n * G }) as never }, 'buy', {
            logSink: sink() as never,
        });
        expect(tip).toEqual({ type: 2, maxFeePerGas: 5n * G, maxPriorityFeePerGas: 5n * G });
    });
});
