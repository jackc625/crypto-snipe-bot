// test/unit/properties/nonceLock.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-30; D-NONCE-AUTHORITY-ALL): the real per-wallet nonce lock
// (src/infra/concurrency/nonceAuthority.ts withNonceLock) under every order fast-check's scheduler picks. The users
// arrive in any order, in both lanes, and some fail after their send. One user holds the lock at a time, each runs
// exactly once, a failing one still releases it, and no nonce is handed out twice.
//
// The wallet's nonce is a counter each user reads and moves on as a signing op does: read it, sign, send, with a
// scheduled step between each. Nothing else stands in for anything.

import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { _resetNonceChainsForTesting, nonceLockHolderOp, withNonceLock } from '../../../src/infra/concurrency/nonceAuthority.ts';
import { propertyParams } from './seed.ts';

const WALLET = '0x1234567890abcdef1234567890abcdef12345678';

const users = fc.array(fc.record({ lane: fc.constantFrom('priority' as const, 'routine' as const), fails: fc.boolean() }), { minLength: 2, maxLength: 6 });

afterEach(() => {
    _resetNonceChainsForTesting();
});

/**
 * Release the scheduled steps one at a time, in the scheduler's order, until none is left. Each waits for the event
 * loop, so a lock hand-over has reached its next step before the scheduler picks again; a lock that is never released
 * leaves its waiters unsettled instead of hanging the run.
 */
async function runSchedule(s: fc.Scheduler): Promise<void> {
    while (s.count() > 0) {
        await s.waitNext(1);
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
}

describe('withNonceLock under any interleaving', () => {
    it('one holder at a time, every user runs once, a failure releases the lock, no nonce is handed out twice', async () => {
        await fc.assert(
            fc.property(fc.scheduler(), users, async (s, plan) => {
                _resetNonceChainsForTesting();
                let latest = 0;
                let holders = 0;
                let mostHolders = 0;
                const handedOut: number[] = [];
                const ran = plan.map(() => 0);
                const settled = plan.map(() => 'pending');

                const use = async (i: number, lane: 'priority' | 'routine', fails: boolean): Promise<void> => {
                    await s.schedule(Promise.resolve(), `user ${i} arrives`);
                    await withNonceLock(
                        'eth',
                        WALLET,
                        async () => {
                            holders += 1;
                            mostHolders = Math.max(mostHolders, holders);
                            ran[i] = (ran[i] ?? 0) + 1;
                            try {
                                await s.schedule(Promise.resolve(), `user ${i} reads the nonce`);
                                const nonce = latest;
                                handedOut.push(nonce);
                                await s.schedule(Promise.resolve(), `user ${i} sends`);
                                latest = nonce + 1;
                                if (fails) throw new Error(`user ${i} fails`);
                            } finally {
                                holders -= 1;
                            }
                        },
                        { lane, op: `user.${i}` },
                    );
                };
                plan.forEach(({ lane, fails }, i) => {
                    void use(i, lane, fails).then(
                        () => (settled[i] = 'done'),
                        (err: unknown) => (settled[i] = err instanceof Error ? err.message : String(err)),
                    );
                });
                await runSchedule(s);

                try {
                    expect(mostHolders).toBe(1);
                    expect(ran).toEqual(plan.map(() => 1));
                    expect(settled).toEqual(plan.map(({ fails }, i) => (fails ? `user ${i} fails` : 'done')));
                    expect(handedOut).toEqual(plan.map((_, i) => i));
                    expect(nonceLockHolderOp('eth', WALLET)).toBeNull();
                } catch (err) {
                    const order = s.report().map((r) => `${r.status} ${r.label}`);
                    throw new Error(`${err instanceof Error ? err.message : String(err)}\nscheduled order: ${order.join('; ')}`, { cause: err });
                }
            }),
            propertyParams(),
        );
    });
});
