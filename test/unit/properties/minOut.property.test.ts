// test/unit/properties/minOut.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-29): the minimum output of a swap (src/submission/minOut.ts) for any quote
// and any slippage. The floor is exact, rounded down, never negative and never above the quote; where no real floor
// exists the call refuses with FloorRefused (a quote of 0, a slippage of 0% or 100%, a floor that rounds to 0).
// Pure functions, no fakes.

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { FloorRefused, floorFromQuote, pctToBps, type FloorRefusedCode } from '../../../src/submission/minOut.ts';
import { propertyParams } from './seed.ts';

const MAX_UINT256 = (1n << 256n) - 1n;

/** The refusal code of `call`, or null when it returned. */
function refusalOf(call: () => unknown): FloorRefusedCode | null {
    try {
        call();
        return null;
    } catch (err) {
        if (err instanceof FloorRefused) return err.code;
        throw err;
    }
}

/** The documented refusal of floorFromQuote(quote, bps), or null where it must give a floor. */
function documentedRefusal(quote: bigint, bps: number): FloorRefusedCode | null {
    if (quote === 0n) return 'quote-zero';
    if (bps === 0 || bps === 10_000) return 'slippage-out-of-range';
    return quote * BigInt(10_000 - bps) < 10_000n ? 'floor-zero' : null;
}

describe('the minimum output of a swap', () => {
    it('floorFromQuote is the exact floor, above 0 and never above the quote, or refuses where documented', async () => {
        await fc.assert(
            fc.property(fc.bigInt({ min: 0n, max: MAX_UINT256 }), fc.integer({ min: 0, max: 10_000 }), (quote, bps) => {
                const refusal = documentedRefusal(quote, bps);
                expect(refusalOf(() => floorFromQuote(quote, bps))).toBe(refusal);
                if (refusal !== null) return;
                const floor = floorFromQuote(quote, bps);
                expect(floor > 0n && floor <= quote).toBe(true);
                // Rounded down: the largest whole amount not above quote x (10000 - bps) / 10000.
                const exactTimesBps = quote * BigInt(10_000 - bps);
                expect(floor * 10_000n <= exactTimesBps && exactTimesBps < (floor + 1n) * 10_000n).toBe(true);
            }),
            {
                ...propertyParams(),
                // The limits on every run: a quote of 0, a slippage of 0% and of 100%.
                examples: [
                    [0n, 500],
                    [1_000n, 0],
                    [1_000n, 10_000],
                ],
            },
        );
    });

    it('pctToBps gives the nearest whole bp, from 0 to 10000, for a percent from 0 to 100', async () => {
        await fc.assert(
            fc.property(fc.double({ min: 0, max: 100, noNaN: true }), (pct) => {
                const bps = pctToBps(pct);
                expect(Number.isInteger(bps) && bps >= 0 && bps <= 10_000).toBe(true);
                expect(Math.abs(bps - pct * 100)).toBeLessThanOrEqual(0.5);
            }),
            { ...propertyParams(), examples: [[0], [100]] },
        );
    });

    it('pctToBps refuses a value that is not a finite number', async () => {
        const notFinite = fc.oneof(fc.constantFrom(NaN, Infinity, -Infinity, null, undefined), fc.string(), fc.bigInt(), fc.boolean());
        await fc.assert(
            fc.property(notFinite, (value) => {
                expect(refusalOf(() => Reflect.apply(pctToBps, undefined, [value]) as unknown)).toBe('slippage-out-of-range');
            }),
            propertyParams(),
        );
    });
});
