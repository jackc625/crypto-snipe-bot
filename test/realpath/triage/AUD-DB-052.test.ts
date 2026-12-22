// test/realpath/triage/AUD-DB-052.test.ts
// Phase 28 plan 28-46 (NAC-7; found by test/unit/properties/envParsers.property.test.ts): the strict numeric parser
// (src/config/schema/fields.ts acceptsNumber) compares the setting's value as a JavaScript number, while the chain
// registry keeps the operator's text and the bot hands that text to ethers parseEther. A native amount above its
// maximum by less than a number can hold at that size rounds to the maximum and is accepted, so the amount used is
// above the documented range. Correct: refused, as any value outside the range. Today: ETH_SNIPE_AMOUNT 1000 ETH + 1 wei
// (maximum 1000) is accepted and read as 1 wei above the maximum.
//
// Pure functions; the environment is the argument the parser takes.

import { describe, it } from 'vitest';
import { parseEther } from 'ethers';
import { EnvNumberError, readChainEnvSetting } from '../../../src/config/envNumber.ts';
import { knownBug } from '../harness/knownBug.ts';

/** The amount in wei the bot would use for this ETH_SNIPE_AMOUNT, or null when the parser refuses it. */
function amountUsed(text: string): bigint | null {
    try {
        const r = readChainEnvSetting('ETH', 'SNIPE_AMOUNT', { ETH_SNIPE_AMOUNT: text });
        return parseEther(r.text ?? String(r.value));
    } catch (err) {
        if (err instanceof EnvNumberError) return null;
        throw err;
    }
}

describe('AUD-DB-052: a native amount a few wei above its maximum is accepted', () => {
    it('amount-above-maximum-accepted: ETH_SNIPE_AMOUNT of 1000 ETH + 1 wei is not refused', (ctx) => {
        knownBug(ctx, 'AUD-DB-052', {
            claim: 'amount-above-maximum-accepted',
            correct: null,
            observed: parseEther('1000') + 1n,
            actual: amountUsed('1000.000000000000000001'),
            expectedPlain: 'ETH_SNIPE_AMOUNT 1 wei above its maximum of 1000 ETH is refused.',
            actualPlain: 'It is accepted, and the bot would use 1000 ETH + 1 wei.',
        });
    });
});
