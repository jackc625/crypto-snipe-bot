// src/utils/minOut.ts
// Phase 24 plan 24-11 Task 4 (OD-15, D-09, D-27; shared by the buy floors here, the exit floors in
// 24-16 and Emergency Sell All in 24-18): the ONE place a swap's minimum output is computed from a
// quote. Slippage is integer basis points; the floor is rounded DOWN, never above the quote, and
// never 0. Anything that would give no real floor refuses with FloorRefused, and the caller skips
// the swap (no retry, no default of 0). Pure: no imports, no I/O.

/** Why a floor was refused. */
export type FloorRefusedCode = 'quote-zero' | 'slippage-out-of-range' | 'floor-zero';

/** No real minimum output can be computed: the swap must not be sent. */
export class FloorRefused extends Error {
    readonly code: FloorRefusedCode;

    constructor(code: FloorRefusedCode, message: string) {
        super(message);
        this.name = 'FloorRefused';
        this.code = code;
    }
}

/** Basis points in one whole: 10 000 bps = 100%. */
const BPS = 10_000;

/**
 * The minimum output for a swap quoted at `quoteOut`, allowing `slippageBps` basis points of
 * slippage: floor(quoteOut * (10000 - slippageBps) / 10000), in exact integer (BigInt) arithmetic.
 * Refuses (FloorRefused) a quote that is not a positive bigint ('quote-zero'), a slippage that is not
 * an integer from 1 to 9999 bps ('slippage-out-of-range'), and a floor that rounds to 0 ('floor-zero').
 */
export function floorFromQuote(quoteOut: bigint, slippageBps: number): bigint {
    if (typeof quoteOut !== 'bigint' || quoteOut <= 0n) {
        throw new FloorRefused('quote-zero', `no floor: the quote is ${String(quoteOut)} (it must be above 0)`);
    }
    if (!Number.isSafeInteger(slippageBps) || slippageBps < 1 || slippageBps > BPS - 1) {
        throw new FloorRefused('slippage-out-of-range', `no floor: slippage ${String(slippageBps)} bps is outside 1..${BPS - 1}`);
    }
    const floor = (quoteOut * BigInt(BPS - slippageBps)) / BigInt(BPS);
    if (floor <= 0n) {
        throw new FloorRefused('floor-zero', `no floor: quote ${quoteOut} less ${slippageBps} bps rounds down to 0`);
    }
    return floor;
}

/**
 * Plan 28-12 (QUAL-07, AC-13): the amount out of a V2 getAmountsOut answer (its second element) as a floor
 * quote. An answer without it refuses the floor with the 'quote-zero' refusal floorFromQuote gave the missing
 * element, same text; never a default.
 */
export function v2QuoteOut(amounts: readonly bigint[]): bigint {
    const out = amounts[1];
    if (out === undefined) throw new FloorRefused('quote-zero', `no floor: the quote is ${String(out)} (it must be above 0)`);
    return out;
}

/**
 * A slippage percent as integer basis points, rounded to the nearest bp (0.125% -> 13 bps).
 * Refuses (FloorRefused 'slippage-out-of-range') a value that is not a finite number.
 */
export function pctToBps(pct: number): number {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) {
        throw new FloorRefused('slippage-out-of-range', `no floor: slippage ${String(pct)}% is not a finite number`);
    }
    return Math.round(pct * 100);
}
