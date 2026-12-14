// test/unit/lockShare.test.ts
// Phase 24 plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-14, D-15): the locked-share rule
// (src/utils/safetyProviders/lockShare.ts computeLockedShare), case by case: active locks only,
// unreported fields count 0, the cross-provider maximum, the custody cap, burns counted once, and the
// basis-point rounding at the 80 percent boundary.

import { describe, expect, it } from 'vitest';
import { computeLockedShare, LP_BURN_ADDRESSES, type LockRecord } from '../../src/utils/safetyProviders/lockShare.ts';

const NOW = 1_800_000_000;
const FUTURE = NOW + 30 * 86_400;
const PAST = NOW - 1;
const LOCKER = '0x59d7d55ddc58494fbbbca29904f108ece82ac7fb';
const OTHER = '0x1111111111111111111111111111111111111111';
const DEAD = '0x000000000000000000000000000000000000dead';
const ZERO = '0x0000000000000000000000000000000000000000';
const SUPPLY = 10_000n * 10n ** 18n;
const pct = (p: number): bigint => (SUPPLY * BigInt(Math.round(p * 100))) / 10_000n;

function lock(over: Partial<LockRecord>): LockRecord {
    return { provider: 'unicrypt', locker: LOCKER, lockKey: 'k1', amount: pct(10), unlockTs: FUTURE, ...over };
}

describe('computeLockedShare (AUD-BUY-028, D-15)', () => {
    it('a locker holding 90 percent of the LP, 60 percent in an active lock and 30 percent in an expired one, counts 60 percent (custody is not all locked)', () => {
        const r = computeLockedShare({
            locks: [lock({ lockKey: 'a', amount: pct(60), unlockTs: FUTURE }), lock({ lockKey: 'b', amount: pct(30), unlockTs: PAST })],
            custodyByLocker: { [LOCKER]: pct(90) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(6000);
        expect(r.activeLockedByLocker[LOCKER]).toBe(pct(60));
        expect(r.ignored).toEqual([{ locker: LOCKER, provider: 'unicrypt', reason: 'expired' }]);
    });

    it('a lock ending exactly now is expired (only an unlock time in the future counts)', () => {
        const r = computeLockedShare({
            locks: [lock({ amount: pct(90), unlockTs: NOW })],
            custodyByLocker: { [LOCKER]: pct(90) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(0);
        expect(r.ignored.map((i) => i.reason)).toEqual(['expired']);
    });

    it('the same 45 percent lock reported by two providers (different identity formats) counts once: the maximum across providers, not the sum', () => {
        const r = computeLockedShare({
            locks: [
                lock({ provider: 'unicrypt', lockKey: 'id:7', amount: pct(45) }),
                lock({ provider: 'goplus', lockKey: `${pct(45)}:${FUTURE}`, amount: pct(45) }),
            ],
            custodyByLocker: { [LOCKER]: pct(100) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(4500);
    });

    it('within one provider, distinct lock keys sum and a repeated key counts once', () => {
        const r = computeLockedShare({
            locks: [lock({ lockKey: 'a', amount: pct(30) }), lock({ lockKey: 'b', amount: pct(25) }), lock({ lockKey: 'a', amount: pct(30) })],
            custodyByLocker: { [LOCKER]: pct(100) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(5500);
    });

    it('the larger provider sum wins for a locker (one provider sees more of its locks than the other)', () => {
        const r = computeLockedShare({
            locks: [
                lock({ provider: 'unicrypt', lockKey: 'a', amount: pct(40) }),
                lock({ provider: 'unicrypt', lockKey: 'b', amount: pct(40) }),
                lock({ provider: 'goplus', lockKey: 'x', amount: pct(50) }),
            ],
            custodyByLocker: { [LOCKER]: pct(100) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(8000);
    });

    it("a provider amount above the locker's on-chain LP balance is capped at that balance", () => {
        const r = computeLockedShare({
            locks: [lock({ amount: pct(95) })],
            custodyByLocker: { [LOCKER]: pct(50) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(5000);
        expect(r.activeLockedByLocker[LOCKER]).toBe(pct(50));
    });

    it('a locker whose LP balance was not read counts 0 and is listed', () => {
        const r = computeLockedShare({ locks: [lock({ amount: pct(95) })], custodyByLocker: {}, burnBalances: {}, totalSupply: SUPPLY, now: NOW });
        expect(r.shareBps).toBe(0);
        expect(r.ignored).toEqual([{ locker: LOCKER, provider: 'unicrypt', reason: 'custody-not-read' }]);
    });

    it('a lock with no reported amount, no unlock time or no locker counts 0 and is listed (fail closed)', () => {
        const r = computeLockedShare({
            locks: [
                lock({ lockKey: 'a', amount: null }),
                lock({ lockKey: 'b', unlockTs: null }),
                lock({ provider: 'mudra', locker: null, lockKey: 'c', amount: pct(90) }),
            ],
            custodyByLocker: { [LOCKER]: pct(100) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(0);
        expect(r.ignored).toEqual([
            { locker: LOCKER, provider: 'unicrypt', reason: 'amount-not-reported' },
            { locker: LOCKER, provider: 'unicrypt', reason: 'unlock-time-not-reported' },
            { locker: '(not reported)', provider: 'mudra', reason: 'locker-not-reported' },
        ]);
    });

    it('burned LP (0xdEaD and the zero address, read on chain) adds to active locks', () => {
        const r = computeLockedShare({
            locks: [lock({ amount: pct(50) })],
            custodyByLocker: { [LOCKER]: pct(50) },
            burnBalances: { [DEAD]: pct(20), [ZERO]: pct(10) },
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(8000);
        expect(r.burned).toBe(pct(30));
        expect(LP_BURN_ADDRESSES).toEqual([ZERO, DEAD]);
    });

    it('a burn address a provider lists as a locked holder is counted only as burn, once', () => {
        const r = computeLockedShare({
            locks: [lock({ provider: 'goplus', locker: DEAD, lockKey: 'burn', amount: pct(40) })],
            custodyByLocker: { [DEAD]: pct(40) },
            burnBalances: { [DEAD]: pct(40) },
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(4000);
        expect(r.activeLockedByLocker[DEAD]).toBeUndefined();
    });

    it('several lockers add', () => {
        const r = computeLockedShare({
            locks: [lock({ amount: pct(50) }), lock({ locker: OTHER, lockKey: 'o', amount: pct(30) })],
            custodyByLocker: { [LOCKER]: pct(50), [OTHER]: pct(30) },
            burnBalances: {},
            totalSupply: SUPPLY,
            now: NOW,
        });
        expect(r.shareBps).toBe(8000);
    });

    it('the 79.99 / 80 percent boundary in basis points, rounded down', () => {
        const at = (amount: bigint, supply: bigint): number =>
            computeLockedShare({ locks: [lock({ amount })], custodyByLocker: { [LOCKER]: amount }, burnBalances: {}, totalSupply: supply, now: NOW }).shareBps;
        expect(at(7_999n, 10_000n)).toBe(7999);
        expect(at(8_000n, 10_000n)).toBe(8000);
        // 79.999... percent rounds down to 7999, never up to the threshold.
        expect(at(79_999_999n, 100_000_000n)).toBe(7999);
        expect(at(2n, 3n)).toBe(6666);
    });

    it('very large amounts stay exact in BigInt; the share never exceeds 10000 and is 0 for a zero supply', () => {
        const huge = 2n ** 200n;
        expect(
            computeLockedShare({ locks: [lock({ amount: huge })], custodyByLocker: { [LOCKER]: huge }, burnBalances: {}, totalSupply: huge + 1n, now: NOW })
                .shareBps,
        ).toBe(9999);
        expect(
            computeLockedShare({
                locks: [lock({ amount: pct(90) })],
                custodyByLocker: { [LOCKER]: pct(90) },
                burnBalances: { [DEAD]: pct(90) },
                totalSupply: SUPPLY,
                now: NOW,
            }).shareBps,
        ).toBe(10000);
        expect(computeLockedShare({ locks: [lock({})], custodyByLocker: { [LOCKER]: 1n }, burnBalances: {}, totalSupply: 0n, now: NOW }).shareBps).toBe(0);
    });
});
