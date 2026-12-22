// test/unit/infra/amounts.test.ts
// Phase 28 plan 28-48 (TEST-09, AC-33): the amount readers of src/infra/amounts.ts on the rows and numbers that the
// real-path cases (test/realpath/amountReaders.test.ts) do not reach: a fail row, an amount that was never recorded,
// a row of the wrong kind, and the edges of a configured limit. Pure functions, no fakes.

import { describe, expect, it } from 'vitest';
import { buyCostWei, buyGasWei, ethNumberToWei, gasWei, positionTokenUnits, sellProceedsWei, type AmountRow } from '../../../src/infra/amounts.ts';

// Rows as the trades table returns them (schema version 11 and later).
const BUY: AmountRow = {
    id: 1,
    action: 'buy',
    amount_in: '10000000000000000',
    amount_out: null,
    gas_cost: null,
    close_kind: null,
    buy_gas_wei: null,
    position_token_units: null,
};
const FAIL: AmountRow = { ...BUY, id: 2, action: 'fail' };
const SELL: AmountRow = { ...BUY, id: 3, action: 'sell', amount_in: '5000000' };

describe('amount readers', () => {
    it('buyCostWei reads a fail row that has an amount, and refuses a fail row or a buy row without one', () => {
        expect(buyCostWei(FAIL)).toBe(10_000_000_000_000_000n);
        expect(() => buyCostWei({ ...FAIL, amount_in: null })).toThrow('trades row 2 (fail) is not a buy row');
        expect(() => buyCostWei({ ...BUY, amount_in: null })).toThrow('trades row 1 (buy) has no amount_in');
    });

    it('an amount that was not recorded (NULL, or a projection without the column) reads as unknown, and gas as 0', () => {
        expect([sellProceedsWei(SELL), gasWei(SELL), buyGasWei(BUY), positionTokenUnits(BUY)]).toEqual([null, 0n, 0n, null]);
        const sell: AmountRow = { action: 'sell', amount_in: '5000000' };
        const buy: AmountRow = { action: 'buy', amount_in: '10000000000000000' };
        expect([sellProceedsWei(sell), gasWei(sell), buyGasWei(buy), positionTokenUnits(buy)]).toEqual([null, 0n, 0n, null]);
    });

    it('buyGasWei and positionTokenUnits refuse a row that is not a buy', () => {
        expect(() => buyGasWei(SELL)).toThrow('trades row 3 (sell) is not a buy row');
        expect(() => positionTokenUnits(SELL)).toThrow('trades row 3 (sell) is not a buy row');
    });

    it('ethNumberToWei gives 0 for 0, cuts decimals below 1 wei, and refuses a negative amount', () => {
        expect(ethNumberToWei(0)).toBe(0n);
        // The number's text has 21 decimals; parseEther refuses more than 18.
        expect(ethNumberToWei(0.000001234567890123456)).toBe(1_234_567_890_123n);
        expect(() => ethNumberToWei(-1)).toThrow('ethNumberToWei: -1 is not a non-negative finite amount');
    });
});
