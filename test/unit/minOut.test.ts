// test/unit/minOut.test.ts
// Phase 24 plan 24-11 Task 4 (OD-15, D-09, D-27): the shared floor helper src/utils/minOut.ts.
// Integer basis points, rounded down, never above the quote, never 0; every refusal is FloorRefused
// with its code.

import { describe, expect, it } from 'vitest';
import { FloorRefused, floorFromQuote, pctToBps, v2QuoteOut } from '../../src/submission/minOut.ts';

function refusal(fn: () => unknown): { name: string; code: string } | null {
    try {
        fn();
        return null;
    } catch (e) {
        expect(e).toBeInstanceOf(FloorRefused);
        return { name: (e as FloorRefused).name, code: (e as FloorRefused).code };
    }
}

describe('floorFromQuote(quoteOut, slippageBps)', () => {
    it('rounds down: quote 999 at 100 bps gives 989 (989.01 rounded down)', () => {
        expect(floorFromQuote(999n, 100)).toBe(989n);
    });

    it('is never above the quote, and keeps exactly (10000 - bps) / 10000 of it', () => {
        for (const [q, bps] of [
            [1_000_000n, 1],
            [1_000_000n, 500],
            [1_000_000n, 9999],
            [12_345n, 250],
        ] as Array<[bigint, number]>) {
            const f = floorFromQuote(q, bps);
            expect(f).toBeLessThanOrEqual(q);
            expect(f).toBe((q * BigInt(10_000 - bps)) / 10_000n);
        }
        expect(floorFromQuote(1_000_000n, 500)).toBe(950_000n);
    });

    it('refuses a quote of 0 or below (quote-zero)', () => {
        expect(refusal(() => floorFromQuote(0n, 500))).toEqual({ name: 'FloorRefused', code: 'quote-zero' });
        expect(refusal(() => floorFromQuote(-1n, 500))).toEqual({ name: 'FloorRefused', code: 'quote-zero' });
        expect(refusal(() => floorFromQuote(1000 as unknown as bigint, 500))).toEqual({ name: 'FloorRefused', code: 'quote-zero' });
    });

    it('refuses 0 bps, 10000 bps and anything that is not an integer from 1 to 9999 (slippage-out-of-range)', () => {
        for (const bps of [0, 10_000, -1, 10_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(
                refusal(() => floorFromQuote(1_000_000n, bps)),
                String(bps),
            ).toEqual({ name: 'FloorRefused', code: 'slippage-out-of-range' });
        }
    });

    it('refuses a floor that rounds to 0 (floor-zero)', () => {
        expect(refusal(() => floorFromQuote(1n, 1))).toEqual({ name: 'FloorRefused', code: 'floor-zero' });
        expect(refusal(() => floorFromQuote(9n, 9999))).toEqual({ name: 'FloorRefused', code: 'floor-zero' });
        expect(floorFromQuote(10_000n, 9999)).toBe(1n);
    });

    it('is exact for very large quotes (BigInt, no float rounding)', () => {
        const q = 2n ** 200n + 12_345n;
        expect(floorFromQuote(q, 500)).toBe((q * 9_500n) / 10_000n);
        const max = 2n ** 256n - 1n;
        expect(floorFromQuote(max, 1)).toBe((max * 9_999n) / 10_000n);
    });
});

describe('v2QuoteOut(amounts)', () => {
    it('gives the amount out of a getAmountsOut answer, and refuses an answer without one (quote-zero)', () => {
        expect(v2QuoteOut([1_000n, 987n])).toBe(987n);
        expect(refusal(() => v2QuoteOut([1_000n]))).toEqual({ name: 'FloorRefused', code: 'quote-zero' });
    });
});

describe('pctToBps(pct)', () => {
    it('converts a percent to the nearest integer basis point', () => {
        expect(pctToBps(5)).toBe(500);
        expect(pctToBps(0.07)).toBe(7);
        expect(pctToBps(0.125)).toBe(13);
        expect(pctToBps(12.5)).toBe(1250);
        expect(pctToBps(0)).toBe(0);
    });

    it('refuses NaN and infinities (slippage-out-of-range)', () => {
        for (const v of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
            expect(
                refusal(() => pctToBps(v)),
                String(v),
            ).toEqual({ name: 'FloorRefused', code: 'slippage-out-of-range' });
        }
    });

    it('a 0% slippage setting never yields a 0 floor: floorFromQuote refuses its 0 bps', () => {
        expect(refusal(() => floorFromQuote(1_000_000n, pctToBps(0)))).toEqual({ name: 'FloorRefused', code: 'slippage-out-of-range' });
    });
});
