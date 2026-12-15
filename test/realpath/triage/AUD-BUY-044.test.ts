// test/realpath/triage/AUD-BUY-044.test.ts
// Phase 24 plan 24-25 Task 1 (D-120): AUD-BUY-044 (24-REVIEW.md CR-03, S1).
//
// The finding: src/bot.ts executeDeliberateBuy re-checks the deliberate buy's guards at signing time
// (refuseDeliberateAtSign: D-26's pause and anti-rug circuit breaker among them) only inside the
// private leg's nonce lock, before the first private signature. The public leg is signed much later
// (after the whole private budget, the no-double-buy reconcile, the affordability re-check, a quote and
// a gas estimate), and its locked body checks no pause and no breaker. An operator who presses Pause
// while the private leg runs, or a breaker that trips on rugs detected on the chain meanwhile, still
// gets a public buy of the full deliberate amount.
//
// How (on the real mechanism): the real executeDeliberateBuy on the ETH harness chain (Flashbots), one
// private attempt (DELIBERATE_BUY_PRIVATE_ATTEMPTS=1) and 5 s reconcile windows. Once the private
// attempt reached the relay:
//   - pause-during-private-leg: the global pause is set (the pause_state row the dashboard's Pause
//     writes, through the bot's own db statement);
//   - breaker-during-private-leg: the chain's anti-rug circuit breaker trips (a one-trigger breaker,
//     ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=1, and one trigger recorded through the breaker's own
//     incrementCircuitBreaker, the call the anti-rug exit makes).
// The private attempt misses its slot, so the deliberate buy goes on to its public leg.
//   Correct:  no public transaction is sent; the public leg refuses at signing time naming the guard.
//   Observed: the public buy is sent (and mined), with no signing-time refusal.
//
// Fixed (plan 24-25 Task 1): the public leg runs refuseDeliberateAtSign inside its own nonce lock before it
// populates or signs anything, the buy's own intent left out of the in-flight buys; a refusal throws
// DeliberateBuyRefused and the signed private attempt is decided from chain truth. Both claims are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';

const OVERRIDES = { DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1', MEV_CONFIRM_WINDOW_MS: '5000' };

/** Run the deliberate buy to its end with `during` applied once its private attempt reached the relay. */
async function deliberateWith(sc: Scenario<'v2'>, during: () => void): Promise<{ publicSends: number; refusedAtSign: string[] | null }> {
    const { node } = sc;
    node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const wallet = sc.wallet.address.toLowerCase();
    let settled = false;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
        () => (settled = true),
        () => (settled = true),
    );
    await stepUntilTrue(() => node.submitted.some((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet), {
        what: 'the private attempt reaching the relay',
        maxSteps: 20_000,
    });
    during();
    // The private attempt misses its slot; a public send is mined in the next block.
    await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
    const publicSends = node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet).length;
    if (publicSends > 0) await settleAntiRugArming(sc, 1);
    const g = opEntries('deliberate.refused.at-sign')[0]?.guards;
    return { publicSends, refusedAtSign: Array.isArray(g) ? (g as string[]) : null };
}

describe("AUD-BUY-044: the deliberate buy's public leg signs without re-checking pause or the circuit breaker", () => {
    it('pause-during-private-leg: the global pause set while the private leg runs does not stop the public buy', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: OVERRIDES })) as Scenario<'v2'>;
        const r = await deliberateWith(sc, () => {
            sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'aud-buy-044 pause during the private leg');
        });
        // closes-finding: AUD-BUY-044
        fixedBug(ctx, 'AUD-BUY-044', {
            claim: 'pause-during-private-leg',
            correct: { publicSends: 0, refusedAtSign: ['pause'] },
            actual: r,
        });
    });

    it(
        'breaker-during-private-leg: the anti-rug circuit breaker tripping while the private leg runs does not stop the public buy',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = (await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...OVERRIDES, ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS: '1' },
            })) as Scenario<'v2'>;
            const cb = await import('../../../src/anti-rug/circuitBreaker.ts');
            const r = await deliberateWith(sc, () => {
                cb.incrementCircuitBreaker(sc.ctx, {
                    token: '0x00000000000000000000000000000000000000bb',
                    pair: '0x00000000000000000000000000000000000000cc',
                    signals: {
                        lpRemovedPct: 95,
                        destination: '0x000000000000000000000000000000000000dead',
                        allowlistHit: 'unsafe',
                        sellSimSlippagePct: null,
                        v2ReservePctBelow: 5,
                    },
                    outcome: 'exited',
                    timestamp: Date.now(),
                    chain: 'eth',
                    rugEventId: 'aud-buy-044',
                });
                if (!cb.isCircuitBreakerTripped('eth')) throw new Error('setup: the one-trigger breaker did not trip');
            });
            // closes-finding: AUD-BUY-044
            fixedBug(ctx, 'AUD-BUY-044', {
                claim: 'breaker-during-private-leg',
                correct: { publicSends: 0, refusedAtSign: ['circuit-breaker'] },
                actual: r,
            });
        },
    );
});
