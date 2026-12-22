// test/realpath/modules/submission/gasPriceCeiling.test.ts
// Phase 24 plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): the total gas-price ceiling on the two sends
// the wallet signs itself (the exit's public fallback sell, src/exitEngine.ts, and the deliberate
// public buy, src/bot.ts), through src/utils/mevStrategies/reconciliation.ts publicFeeOverrides: the
// same fee ethers would fill (2 x the latest base fee + the node's priority fee; legacy: the gas
// price), clamped to the leg's ceiling, and refused (logged and alerted naming the knob) when the base
// fee alone is above it. The strategies' sends are covered through the real relay in
// test/realpath/triage/AUD-TX-019.test.ts.
//
// Plan 28-40 (D-07, D-10): moved from test/unit/mevStrategies/gasPriceCeiling.test.ts, whose cases read the fees from a
// hand-built provider cast to never. Here every read is the scenario's real JSON-RPC provider asking the fake node: an
// EIP-1559 fee market is a mined block's base fee and the node's priority fee, a legacy one the node's gas price. The
// chain settings are still the shipped ones (test/helpers/strategyChain.ts STRATEGY_CHAIN), and the log sink and alert
// are the function's own injected logger and alert (the allowed fakes).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it, vi } from 'vitest';
import { must } from '../../../helpers/must.ts';
import { STRATEGY_CHAIN } from '../../../helpers/strategyChain.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { GasPriceCeilingError, publicFeeOverrides } from '../../../../src/submission/mev/reconciliation.ts';

const G = 1_000_000_000n;

/** An eth scenario whose node answers an EIP-1559 fee market: the head block's base fee and the priority fee. */
async function eip1559(baseFee: bigint, priority: bigint): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    sc.node.mine({ baseFeePerGas: baseFee });
    sc.node.setFees({ maxPriorityFeePerGas: priority });
    return sc;
}

function sink() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('publicFeeOverrides: the total gas-price ceiling on the public sends (AUD-TX-019)', () => {
    it('below the ceiling it is the fee ethers would fill: 2 x base + the priority fee (eth, buy)', { timeout: 60_000 }, async () => {
        const sc = await eip1559(10n * G, 2n * G);
        const fee = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: sc.ctx.httpProvider }, 'buy', { logSink: sink() }));
        expect(fee).toEqual({ type: 2, maxFeePerGas: 22n * G, maxPriorityFeePerGas: 2n * G });
    });

    it('2 x base + the priority fee above the ceiling is clamped to it (eth routine sell, base 60 gwei: 122 -> 100)', { timeout: 60_000 }, async () => {
        const sc = await eip1559(60n * G, 2n * G);
        const fee = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: sc.ctx.httpProvider }, 'sell', { logSink: sink() }));
        expect(fee).toEqual({ type: 2, maxFeePerGas: 100n * G, maxPriorityFeePerGas: 2n * G });
    });

    it(
        'a base fee above the routine ceiling refuses the sell, logged and alerted naming ETH_MAX_GAS_PRICE_GWEI; the anti-rug leg is clamped to its own',
        { timeout: 60_000 },
        async () => {
            const sc = await eip1559(200n * G, 2n * G);
            const ctx = { chain: STRATEGY_CHAIN.eth, httpProvider: sc.ctx.httpProvider };
            const log = sink();
            const alert = vi.fn<(msg: string) => Promise<void>>(async () => undefined);
            const from = sc.node.callLog.length;
            await expect(stepUntil(publicFeeOverrides(ctx, 'sell', { alert, logSink: log }))).rejects.toBeInstanceOf(GasPriceCeilingError);
            expect(must(log.error.mock.calls[0], 'the refusal log')[0]).toMatchObject({
                op: 'mev.fee.total-ceiling',
                leg: 'sell',
                knob: 'ETH_MAX_GAS_PRICE_GWEI',
                ceilingWei: (100n * G).toString(),
                priceWei: (200n * G).toString(),
            });
            expect(alert).toHaveBeenCalledTimes(1);
            expect(must(alert.mock.calls[0], 'the alert call')[0]).toContain('ETH_MAX_GAS_PRICE_GWEI');
            // The refused send read no fee data: getFeeData's priority-fee request never reached the node.
            expect(
                sc.node.callLog
                    .slice(from)
                    .map((c) => c.method)
                    .filter((m) => m === 'eth_maxPriorityFeePerGas'),
            ).toEqual([]);
            const antiRug = await stepUntil(publicFeeOverrides(ctx, 'antirug-sell', { logSink: sink() }));
            expect(antiRug).toEqual({ type: 2, maxFeePerGas: 300n * G, maxPriorityFeePerGas: 2n * G });
        },
    );

    it(
        'legacy (bsc): the gas price, refused above the ceiling, and a priority fee above the clamped maxFee never exceeds it',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const httpProvider = sc.ctx.httpProvider;
            sc.node.setFees({ legacy: true, gasPrice: 3n * G });
            const ok = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.bsc, httpProvider }, 'buy', { logSink: sink() }));
            expect(ok).toEqual({ type: 0, gasPrice: 3n * G });
            sc.node.setFees({ gasPrice: 21n * G });
            await expect(stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.bsc, httpProvider }, 'buy', { logSink: sink() }))).rejects.toMatchObject({
                code: 'GAS_PRICE_ABOVE_CEILING',
                knob: 'BSC_MAX_GAS_PRICE_GWEI',
            });
            sc.node.setFees({ legacy: false, maxPriorityFeePerGas: 9n * G });
            sc.node.mine({ baseFeePerGas: 1n * G });
            const tip = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.base, httpProvider }, 'buy', { logSink: sink() }));
            expect(tip).toEqual({ type: 2, maxFeePerGas: 5n * G, maxPriorityFeePerGas: 5n * G });
        },
    );
});
