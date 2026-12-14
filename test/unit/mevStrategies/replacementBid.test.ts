// test/unit/mevStrategies/replacementBid.test.ts
// Phase 24 plan 24-12 Task 7 (AUD-TX-018, card OD-55, ruling D-17): replacementBid is the one rule a
// same-nonce retry is priced by. Each fee field is max(market, previous x 1.125) rounded up, then
// capped (EIP-1559: maxFeePerGas by the total ceiling, the tip by the tip cap and never above
// maxFeePerGas; legacy: the gas price by the total ceiling); a cap that leaves a field under the bump is
// 'below-bump'. The real-path legacy proof is test/realpath/triage/AUD-TX-018.test.ts.
import { describe, it, expect } from 'vitest';
import { replacementBid, attemptBid } from '../../../src/utils/mevStrategies/reconciliation.ts';
import { ReplacementBelowBumpError } from '../../../src/utils/mevStrategies/types.ts';

const G = 1_000_000_000n;
const WIDE = { tipWei: 1_000n * G, totalWei: 1_000n * G };

describe('replacementBid (AUD-TX-018, D-17)', () => {
    it('EIP-1559: both fields rise at least 12.5% over the previous bid, rounded up, when the market is lower', () => {
        const r = replacementBid(
            { maxFeePerGas: 41n * G, maxPriorityFeePerGas: 1n * G + 1n },
            { maxFeePerGas: 40n * G, maxPriorityFeePerGas: 1n * G },
            WIDE,
            'eip1559',
        );
        expect(r).toEqual({ kind: 'bid', bid: { maxFeePerGas: (41n * G * 9n + 7n) / 8n, maxPriorityFeePerGas: ((1n * G + 1n) * 9n + 7n) / 8n } });
        if (r.kind !== 'bid' || 'gasPrice' in r.bid) throw new Error('unreachable');
        // Rounded up: 1000000001 x 1.125 = 1125000001.125 -> 1125000002.
        expect(r.bid.maxPriorityFeePerGas).toBe(1_125_000_002n);
    });

    it('EIP-1559: a market bid already above the bump is kept as it is', () => {
        const market = { maxFeePerGas: 60n * G, maxPriorityFeePerGas: 3n * G };
        expect(replacementBid({ maxFeePerGas: 40n * G, maxPriorityFeePerGas: 2n * G }, market, WIDE, 'eip1559')).toEqual({ kind: 'bid', bid: market });
    });

    it('EIP-1559: a total ceiling under the bumped fee cap is below-bump on maxFeePerGas', () => {
        const r = replacementBid(
            { maxFeePerGas: 90n * G, maxPriorityFeePerGas: 2n * G },
            { maxFeePerGas: 90n * G, maxPriorityFeePerGas: 2n * G },
            { tipWei: 25n * G, totalWei: 100n * G },
            'eip1559',
        );
        expect(r).toEqual({ kind: 'below-bump', field: 'maxFeePerGas', neededWei: (90n * G * 9n + 7n) / 8n, capWei: 100n * G });
    });

    it('EIP-1559: a tip cap under the bumped tip is below-bump on maxPriorityFeePerGas', () => {
        const r = replacementBid(
            { maxFeePerGas: 40n * G, maxPriorityFeePerGas: 24n * G },
            { maxFeePerGas: 40n * G, maxPriorityFeePerGas: 24n * G },
            { tipWei: 25n * G, totalWei: 300n * G },
            'eip1559',
        );
        expect(r).toEqual({ kind: 'below-bump', field: 'maxPriorityFeePerGas', neededWei: 27n * G, capWei: 25n * G });
    });

    it('legacy: the one gas price rises at least 12.5%, and a ceiling under it is below-bump on gasPrice', () => {
        expect(replacementBid({ gasPrice: 10n * G }, { gasPrice: 10n * G + G / 10n }, WIDE, 'legacy')).toEqual({
            kind: 'bid',
            bid: { gasPrice: 11_250_000_000n },
        });
        expect(replacementBid({ gasPrice: 18n * G }, { gasPrice: 18n * G }, { tipWei: 0n, totalWei: 20n * G }, 'legacy')).toEqual({
            kind: 'below-bump',
            field: 'gasPrice',
            neededWei: 20_250_000_000n,
            capWei: 20n * G,
        });
    });

    it('refuses mixed fee shapes (a programming error, never a silent bid)', () => {
        expect(() => replacementBid({ gasPrice: G }, { maxFeePerGas: G, maxPriorityFeePerGas: G }, WIDE, 'eip1559')).toThrow(/EIP-1559/);
        expect(() => replacementBid({ maxFeePerGas: G, maxPriorityFeePerGas: G }, { gasPrice: G }, WIDE, 'legacy')).toThrow(/legacy/);
    });

    it('attemptBid: a fresh nonce bids the market; a same-nonce retry the rule; below the bump it throws ReplacementBelowBumpError naming the key', () => {
        const market = { maxFeePerGas: 40n * G, maxPriorityFeePerGas: G };
        expect(attemptBid({ attempt: 0, nonce: 7, priorityFeeWei: G }, market, { wei: 100n * G, knob: 'ETH_MAX_GAS_PRICE_GWEI' }, 'eip1559')).toEqual(market);
        const prev = { maxFeePerGas: 95n * G, maxPriorityFeePerGas: G };
        let thrown: unknown;
        try {
            attemptBid(
                { attempt: 1, nonce: 7, priorityFeeWei: G, previousBid: prev, tipCapWei: 25n * G, tipCapKnob: 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' },
                market,
                { wei: 100n * G, knob: 'ETH_MAX_GAS_PRICE_GWEI' },
                'eip1559',
            );
        } catch (err) {
            thrown = err;
        }
        expect(thrown).toBeInstanceOf(ReplacementBelowBumpError);
        expect((thrown as ReplacementBelowBumpError).nonce).toBe(7);
        expect((thrown as ReplacementBelowBumpError).blockedBy).toEqual({
            field: 'maxFeePerGas',
            neededWei: (95n * G * 9n + 7n) / 8n,
            capWei: 100n * G,
            knob: 'ETH_MAX_GAS_PRICE_GWEI',
        });
    });
});
