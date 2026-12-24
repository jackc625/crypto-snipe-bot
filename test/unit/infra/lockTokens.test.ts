// test/unit/infra/lockTokens.test.ts
// Phase 27 plan 27-23 Task 1 (STRUCT-06, NAC-5; CONTEXT D-03): the nonce-lock and sell-lock tokens.
//
// Holding a lock is a type. withNonceLock hands its op a NonceLockHeld; acquiring the per-token sell
// lock yields a SellLockHeld (null when another exit holds it); the anti-rug hand-off gives the new
// holder its own SellLockHeld. A helper typed to need a token cannot be called without one: the
// `@ts-expect-error` lines below fail `npm run typecheck` if the call ever compiles. At run time the
// token is one plain value: no check and no throw is added (D-03 rejected a sellLockHolder() check).
// Nothing is mocked.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { must } from '../../helpers/must.ts';
import { withNonceLock, createNonceLockTicket, _resetNonceChainsForTesting, type NonceLockHeld } from '../../../src/infra/concurrency/nonceAuthority.ts';
import {
    tryAcquireSellLock,
    releaseSellLock,
    requestAntiRugUpgrade,
    _resetSellLocksForTesting,
    type SellLockHandoff,
    type SellLockHeld,
} from '../../../src/infra/concurrency/exitManager.ts';

const WALLET = '0xAbCdEf0000000000000000000000000000000001';
const TOKEN = '0x1234567890ABCDEF1234567890abcdef12345678';

/** A stand-in for a helper extracted from a money-path function that runs under the nonce lock. */
function needsNonceLock(held: NonceLockHeld): string {
    return held.key;
}

/** A stand-in for a helper that runs under the token's sell lock. */
function needsSellLock(held: SellLockHeld): string {
    return held.key;
}

afterEach(() => {
    _resetNonceChainsForTesting();
    _resetSellLocksForTesting();
});

describe('a helper that needs a lock token cannot be called without one (D-03)', () => {
    it('the nonce-lock token is required and cannot be built from a look-alike object', () => {
        // @ts-expect-error a helper that needs the nonce lock cannot be called without its token
        expect(() => needsNonceLock()).toThrow(TypeError);
        // @ts-expect-error a plain object with the same key is not a token: only withNonceLock makes one
        expect(needsNonceLock({ key: 'eth:0xabc' })).toBe('eth:0xabc');
    });

    it('the sell-lock token is required and cannot be built from a look-alike object or a boolean', () => {
        // @ts-expect-error a helper that needs the sell lock cannot be called without its token
        expect(() => needsSellLock()).toThrow(TypeError);
        // @ts-expect-error a plain object with the same key is not a token: only the sell lock makes one
        expect(needsSellLock({ key: 'eth:0xabc' })).toBe('eth:0xabc');
        // @ts-expect-error the old boolean answer is not a token either
        expect(needsSellLock(true)).toBeUndefined();
    });
});

describe('withNonceLock hands its op a NonceLockHeld', () => {
    it("the op receives a token whose key names the lock's chain and wallet (lower-cased)", async () => {
        const key = await withNonceLock('ETH', WALLET, async (held) => needsNonceLock(held));
        expect(key).toBe(`eth:${WALLET.toLowerCase()}`);
    });

    it('the op also receives the token when the caller passes an atBody hook', async () => {
        const seen: string[] = [];
        const key = await withNonceLock('eth', WALLET, async (held) => needsNonceLock(held), { op: 'test.atbody', atBody: (op) => seen.push(op) });
        expect(seen).toEqual(['test.atbody']);
        expect(key).toBe(`eth:${WALLET.toLowerCase()}`);
    });

    it("a zero-argument op (today's 20 callers) still compiles and runs", async () => {
        expect(await withNonceLock('eth', WALLET, async () => 7)).toBe(7);
    });

    it('the token is one plain value: its only field is the key', async () => {
        const held = await withNonceLock('eth', WALLET, async (h) => h);
        expect(Object.keys(held)).toEqual(['key']);
    });
});

describe('acquiring the sell lock yields a SellLockHeld, or null when another exit holds it', () => {
    it('a free lock gives a token whose key names the chain and token; a held one gives null; a release frees it again', () => {
        const held = tryAcquireSellLock('eth', TOKEN);
        expect(held).not.toBeNull();
        if (held === null) return;
        expect(needsSellLock(held)).toBe(`eth:${TOKEN.toLowerCase()}`);
        expect(Object.keys(held)).toEqual(['key']);
        expect(tryAcquireSellLock('eth', TOKEN)).toBeNull();
        expect(releaseSellLock('eth', TOKEN)).toBe('released');
        expect(tryAcquireSellLock('eth', TOKEN)).not.toBeNull();
    });

    it('the hand-off gives the waiting anti-rug dispatch its own token for the same lock', async () => {
        const first = tryAcquireSellLock('eth', TOKEN, { ticket: createNonceLockTicket(), holder: 'exit' });
        expect(first).not.toBeNull();
        const received: SellLockHandoff[] = [];
        const upgrade = requestAntiRugUpgrade('eth', TOKEN, async (h) => {
            received.push(h);
            return true;
        });
        expect(upgrade).not.toBeNull();
        expect(releaseSellLock('eth', TOKEN)).toBe('handed-off');
        expect(await upgrade).toBe(true);
        expect(received).toHaveLength(1);
        const h = must(received[0], 'the handed-off sell lock');
        expect(needsSellLock(h.held)).toBe(`eth:${TOKEN.toLowerCase()}`);
        expect(h.held).not.toBe(first);
        // The handoff ended, so its release (chained after the result) frees the lock.
        await vi.waitFor(() => {
            expect(tryAcquireSellLock('eth', TOKEN)).not.toBeNull();
        });
    });
});
