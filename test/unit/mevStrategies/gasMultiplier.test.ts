// test/unit/mevStrategies/gasMultiplier.test.ts
// Phase 19 Gap-1 closure (2026-05-24): the applyGasMultiplier helper the strategies apply to the fee before they sign
// (the pre-Gap-1 code discarded the multiplier via `void gasMultiplier;` in src/exitEngine.ts).
//
// Plan 28-40 (D-07, D-10): the strategy cases (Tests 7 to 10: the multiplier reaching the signed transaction, clamped
// to the tip ceiling) moved to test/realpath/modules/submission/gasMultiplier.test.ts, where the bot's own strategies
// sign with the scenario's real wallet on the fake node instead of a hand-built provider and wallet cast to ethers types.
import { describe, it, expect } from 'vitest';
import { applyGasMultiplier } from '../../../src/submission/mev/types.ts';

// -----------------------------------------------------------------------------
// applyGasMultiplier helper — pure unit tests
// -----------------------------------------------------------------------------

describe('Phase 19 Gap-1 closure — applyGasMultiplier helper', () => {
    it('Test 1: undefined multiplier returns fee unchanged (default — no elevation)', () => {
        expect(applyGasMultiplier(100n, undefined)).toBe(100n);
        expect(applyGasMultiplier(0n, undefined)).toBe(0n);
    });

    it('Test 2: multiplier=1 returns fee unchanged (no-op for non-anti-rug reasons)', () => {
        expect(applyGasMultiplier(100n, 1)).toBe(100n);
        expect(applyGasMultiplier(1n, 1)).toBe(1n);
    });

    it('Test 3: multiplier=2.0 doubles fee (anti-rug exit default for all chains)', () => {
        expect(applyGasMultiplier(100n, 2.0)).toBe(200n);
        expect(applyGasMultiplier(1_000_000_000n, 2.0)).toBe(2_000_000_000n);
    });

    it('Test 4: fractional multipliers honored via *100/100n bigint math (no FP drift)', () => {
        expect(applyGasMultiplier(100n, 1.5)).toBe(150n);
        expect(applyGasMultiplier(200n, 1.25)).toBe(250n);
        // 1.1 * 100 = 110 in fp64 (no drift at 2 decimals)
        expect(applyGasMultiplier(1000n, 1.1)).toBe(1100n);
    });

    it('Test 5: null fee passes through (no maxFeePerGas available on legacy-only chain)', () => {
        expect(applyGasMultiplier(null, 2.0)).toBe(null);
        expect(applyGasMultiplier(null, undefined)).toBe(null);
    });

    it('Test 6: undefined fee passes through', () => {
        expect(applyGasMultiplier(undefined, 2.0)).toBe(undefined);
    });
});
