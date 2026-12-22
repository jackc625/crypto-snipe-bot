// test/realpath/properties/claims.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-30): the real buy claim (src/execution/buyState.ts claimBuy) and the real
// sell lock (src/infra/concurrency/exitManager.ts tryAcquireSellLock) under every order fast-check's scheduler picks.
// Concurrent triggers for one chain:token, in any address case, give at most one buy and at most one sell; a trigger is
// refused exactly while another holds the token's claim, and the release lets the next one in.
//
// Only the harness mocks are in use (harness/setup.ts); the chain context is the scenario's.

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { getAddress } from 'ethers';
import { createScenario } from '../harness/world.ts';
import { propertyParams } from '../../unit/properties/seed.ts';

const triggers = fc.array(
    fc.record({
        side: fc.constantFrom('buy' as const, 'sell' as const),
        token: fc.constantFrom('scenario' as const, 'other' as const),
        lowercase: fc.boolean(),
    }),
    { minLength: 2, maxLength: 8 },
);

describe('the buy claim and the sell lock under any interleaving', () => {
    it('at most one buy and one sell hold a chain:token at a time, and a release allows the next', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // The scenario graph's own module instances.
        const { claimBuy, releaseBuyClaim } = await import('../../../src/execution/buyState.ts');
        const { tryAcquireSellLock, releaseSellLock } = await import('../../../src/infra/concurrency/exitManager.ts');
        const chain = sc.ctx.chain.name;
        const tokens = { scenario: getAddress(sc.token), other: getAddress(`0x${'ab'.repeat(20)}`) };

        /** Take the claim of `side` on `token`: its release, or null when it is refused. */
        const claim = (side: 'buy' | 'sell', token: string): (() => void) | null => {
            if (side === 'buy') {
                const key = claimBuy(sc.ctx, token, 'property');
                return key === null
                    ? null
                    : () => {
                          releaseBuyClaim(key);
                      };
            }
            return tryAcquireSellLock(chain, token) === null
                ? null
                : () => {
                      releaseSellLock(chain, token);
                  };
        };

        await fc.assert(
            fc.property(fc.scheduler(), triggers, async (s, plan) => {
                const holding = new Map<string, number>();
                const answers: Array<{ trigger: string; heldByAnother: boolean; claimed: boolean }> = [];
                const trigger = async (i: number, side: 'buy' | 'sell', name: 'scenario' | 'other', lowercase: boolean): Promise<void> => {
                    const token = lowercase ? tokens[name].toLowerCase() : tokens[name];
                    const slot = `${side} ${name}`;
                    await s.schedule(Promise.resolve(), `trigger ${i} (${slot}) arrives`);
                    const release = claim(side, token);
                    const others = holding.get(slot) ?? 0;
                    answers.push({ trigger: `trigger ${i} (${slot})`, heldByAnother: others > 0, claimed: release !== null });
                    if (release === null) return;
                    holding.set(slot, others + 1);
                    try {
                        await s.schedule(Promise.resolve(), `trigger ${i} (${slot}) finishes`);
                    } finally {
                        holding.set(slot, (holding.get(slot) ?? 0) - 1);
                        release();
                    }
                };
                await s.waitFor(Promise.all(plan.map((t, i) => trigger(i, t.side, t.token, t.lowercase))));
                expect(answers).toEqual(answers.map((a) => ({ ...a, claimed: !a.heldByAnother })));
            }),
            propertyParams(),
        );
    });
});
