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
import { createScenario, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import { GasPriceCeilingError, publicFeeOverrides } from '../../../../src/submission/mev/reconciliation.ts';

const G = 1_000_000_000n;

/** An eth scenario whose node answers an EIP-1559 fee market: the head block's base fee and the priority fee. */
async function eip1559(baseFee: bigint, priority: bigint): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    sc.node.mine({ baseFeePerGas: baseFee });
    sc.node.setFees({ maxPriorityFeePerGas: priority });
    return sc;
}

/** The refusal's text, as logged and alerted. */
function refusalText(title: string, leg: string, chain: string, price: string, knob: string, ceilingGwei: string): string {
    return (
        `*${title} NOT SENT* on ${chain}: the ${price} gwei) is above the ${leg}'s total gas-price ceiling ${knob} (${ceilingGwei} gwei); ` +
        `nothing was signed or sent. It is tried again when gas falls; raise ${knob} only if a spike like this is worth paying.`
    );
}

function sink() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('publicFeeOverrides: the total gas-price ceiling on the public sends (AUD-TX-019)', () => {
    it('below the ceiling it is the fee ethers would fill: 2 x base + the priority fee (eth, buy)', { timeout: 60_000 }, async () => {
        const sc = await eip1559(10n * G, 2n * G);
        const log = sink();
        const fee = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.eth, httpProvider: sc.ctx.httpProvider }, 'buy', { logSink: log }));
        expect(fee).toEqual({ type: 2, maxFeePerGas: 22n * G, maxPriorityFeePerGas: 2n * G });
        // A tip under the leg's tip ceiling is not reported as capped (tx.public.tip-capped).
        expect(log.info).not.toHaveBeenCalled();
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
            expect(must(alert.mock.calls[0], 'the alert call')[0]).toBe(
                refusalText('Sell', 'sell', 'eth', 'base fee (200.0', 'ETH_MAX_GAS_PRICE_GWEI', '100.0'),
            );
            // The refused send read no fee data: getFeeData's priority-fee request never reached the node.
            expect(
                sc.node.callLog
                    .slice(from)
                    .map((c) => c.method)
                    .filter((m) => m === 'eth_maxPriorityFeePerGas'),
            ).toEqual([]);
            const antiRug = await stepUntil(publicFeeOverrides(ctx, 'antirug-sell', { logSink: sink() }));
            expect(antiRug).toEqual({ type: 2, maxFeePerGas: 300n * G, maxPriorityFeePerGas: 2n * G });
            // Above its own ceiling the anti-rug sell is refused too; with no alert given, it is logged once.
            sc.node.mine({ baseFeePerGas: 400n * G });
            await stepFor(1_000);
            const antiRugLog = sink();
            await expect(stepUntil(publicFeeOverrides(ctx, 'antirug-sell', { logSink: antiRugLog }))).rejects.toBeInstanceOf(GasPriceCeilingError);
            expect(antiRugLog.error.mock.calls.map(([, text]: unknown[]) => text)).toEqual([
                refusalText('Anti-rug sell', 'anti-rug sell', 'eth', 'base fee (400.0', 'ETH_ANTIRUG_MAX_GAS_PRICE_GWEI', '300.0'),
            ]);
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
            // The refusal stands when its alert cannot be sent, and the failed alert is logged.
            const log = sink();
            const err = new Error('alert channel down');
            const alert = vi.fn<(msg: string) => Promise<void>>(async () => Promise.reject(err));
            await expect(stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.bsc, httpProvider }, 'buy', { alert, logSink: log }))).rejects.toMatchObject({
                code: 'GAS_PRICE_ABOVE_CEILING',
                knob: 'BSC_MAX_GAS_PRICE_GWEI',
            });
            expect(alert.mock.calls).toEqual([[refusalText('Buy', 'buy', 'bsc', 'gas price (21.0', 'BSC_MAX_GAS_PRICE_GWEI', '20.0')]]);
            expect(log.error.mock.calls.map(([fields]: unknown[]) => fields).slice(1)).toEqual([{ op: 'mev.fee.total-ceiling', chain: 'bsc', err }]);
            sc.node.setFees({ legacy: false, maxPriorityFeePerGas: 9n * G });
            sc.node.mine({ baseFeePerGas: 1n * G });
            const tip = await stepUntil(publicFeeOverrides({ chain: STRATEGY_CHAIN.base, httpProvider }, 'buy', { logSink: sink() }));
            expect(tip).toEqual({ type: 2, maxFeePerGas: 5n * G, maxPriorityFeePerGas: 5n * G });
        },
    );
});
