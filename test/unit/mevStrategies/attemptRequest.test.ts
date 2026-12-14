// test/unit/mevStrategies/attemptRequest.test.ts
// Phase 24 plan 24-12 Task 9 (AUD-BUY-018, card OD-32, ruling D-16): the transaction one escalation
// attempt signs. Attempt 0 signs the first build; a later attempt of a buy (its handle carries the
// caller's builder as `rebuild`) signs a fresh build's calldata (its own swap deadline) and keeps the
// first build's other fields; a rebuild that changes the target or the value is refused (fail closed).
// The real-path proof is test/realpath/triage/AUD-BUY-018.test.ts.
import { describe, it, expect } from 'vitest';
import { attemptRequest } from '../../../src/utils/mevStrategies/reconciliation.ts';

const ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
const first = { to: ROUTER, value: 5n, data: '0xaa', gasLimit: 200_000n };

describe('attemptRequest (AUD-BUY-018, D-16)', () => {
    it('attempt 0, or a handle with no rebuild, signs the first build unchanged (no rebuild call)', async () => {
        let calls = 0;
        const rebuild = async () => {
            calls += 1;
            return { to: ROUTER, value: 5n, data: '0xbb' };
        };
        expect(await attemptRequest({ attempt: 0 }, first, { rebuild })).toBe(first);
        expect(await attemptRequest({ attempt: 2 }, first, {})).toBe(first);
        expect(await attemptRequest({ attempt: 2 }, first, undefined)).toBe(first);
        expect(calls).toBe(0);
    });

    it("a later attempt signs the fresh calldata and keeps the first build's gas limit, target and value", async () => {
        const out = await attemptRequest({ attempt: 1 }, first, {
            rebuild: async () => ({ to: ROUTER.toLowerCase(), value: 5n, data: '0xbb', gasLimit: 999_999n }),
        });
        expect(out).toEqual({ to: ROUTER, value: 5n, data: '0xbb', gasLimit: 200_000n });
    });

    it('a rebuild that changes the target or the value is refused (nothing to sign)', async () => {
        await expect(
            attemptRequest({ attempt: 1 }, first, { rebuild: async () => ({ to: '0x0000000000000000000000000000000000000001', value: 5n, data: '0xbb' }) }),
        ).rejects.toThrow(/changed its target or value/);
        await expect(attemptRequest({ attempt: 1 }, first, { rebuild: async () => ({ to: ROUTER, value: 6n, data: '0xbb' }) })).rejects.toThrow(
            /changed its target or value/,
        );
    });
});
