// test/unit/properties/feeCeiling.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-29): the total gas-price ceiling (src/submission/mev/gasMath.ts) for any
// ceiling, on the routine legs (buy, sell) and the anti-rug leg. A fee at the ceiling or 1 wei below it passes unchanged,
// a fee 1 wei above it is capped to it (capFeeToCeiling), and a market already above it refuses the send
// (enforceGasPriceCeiling). Only the log sink the function takes is a stand-in.

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { GasPriceCeilingError, capFeeToCeiling, enforceGasPriceCeiling, gasPriceCeiling } from '../../../src/submission/mev/gasMath.ts';
import type { FeeLeg, StrategyChainConfig } from '../../../src/submission/mev/types.ts';
import { STRATEGY_CHAIN } from '../../helpers/strategyChain.ts';
import { propertyParams } from './seed.ts';

const wei = fc.bigInt({ min: 1n, max: 10n ** 18n });
const legs = fc.constantFrom<FeeLeg>('buy', 'sell', 'antirug-sell');
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** The shipped eth settings with these two ceilings. */
function chainWith(routine: bigint, antiRug: bigint): StrategyChainConfig {
    return { ...STRATEGY_CHAIN.eth, gas: { ...STRATEGY_CHAIN.eth.gas, maxGasPriceWei: routine, antiRugMaxGasPriceWei: antiRug } };
}

describe("the leg's total gas-price ceiling", () => {
    it('capFeeToCeiling leaves a fee at or 1 wei below the ceiling unchanged and caps anything above it', async () => {
        await fc.assert(
            fc.property(wei, wei, legs, wei, (routine, antiRug, leg, over) => {
                const ceiling = gasPriceCeiling(chainWith(routine, antiRug), leg).wei;
                expect(ceiling).toBe(leg === 'antirug-sell' ? antiRug : routine);
                for (const fee of [ceiling - 1n, ceiling]) {
                    expect(capFeeToCeiling({ gasPrice: fee }, ceiling)).toEqual({ gasPrice: fee });
                    expect(capFeeToCeiling({ maxFeePerGas: fee, maxPriorityFeePerGas: fee }, ceiling)).toEqual({
                        maxFeePerGas: fee,
                        maxPriorityFeePerGas: fee,
                    });
                }
                for (const fee of [ceiling + 1n, ceiling + over]) {
                    expect(capFeeToCeiling({ gasPrice: fee }, ceiling)).toEqual({ gasPrice: ceiling });
                    expect(capFeeToCeiling({ maxFeePerGas: fee, maxPriorityFeePerGas: fee }, ceiling)).toEqual({
                        maxFeePerGas: ceiling,
                        maxPriorityFeePerGas: ceiling,
                    });
                }
            }),
            propertyParams(),
        );
    });

    it('enforceGasPriceCeiling allows a market at or 1 wei below the ceiling and refuses it 1 wei above', async () => {
        await fc.assert(
            fc.property(wei, wei, legs, fc.constantFrom('eip1559' as const, 'legacy' as const), async (routine, antiRug, leg, kind) => {
                const chain = chainWith(routine, antiRug);
                const ceiling = gasPriceCeiling(chain, leg).wei;
                const enforce = (priceWei: bigint) =>
                    enforceGasPriceCeiling({ chain }, kind === 'eip1559' ? { kind, baseFeeWei: priceWei } : { kind, gasPriceWei: priceWei }, leg, {
                        logSink: silent,
                    });
                expect(await enforce(ceiling - 1n)).toBe(ceiling);
                expect(await enforce(ceiling)).toBe(ceiling);
                await expect(enforce(ceiling + 1n)).rejects.toBeInstanceOf(GasPriceCeilingError);
            }),
            propertyParams(),
        );
    });
});
