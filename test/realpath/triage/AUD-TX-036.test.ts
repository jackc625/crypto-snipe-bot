// test/realpath/triage/AUD-TX-036.test.ts
// Phase 24 plan 24-26 Task 1 (AUD-TX-036, 24-REVIEW.md CR-14; D-57, D-58): the Flashbots anti-rug
// taker decides a takeover race once, right after its bundle's FIRST target block exists
// (src/utils/mevStrategies/flashbots.ts submit: priorHashMined after signAndSubmit). The bundle still
// targets the next MEV_BUY_TARGET_BLOCKS - 1 blocks, and the lender's public transaction is still in
// the public pool. When the lender mines one block later, the shared helper's reconcile
// (src/utils/mevStrategies/reconciliation.ts) sees the nonce advance with no receipt for the bundle's
// hash and reports landed-not-ours; the anti-rug exit's single private attempt throws, the guard reads
// the private inclusion as inconclusive and skips the public fallback, and nothing is sold.
//
// Claim flashbots-taker-lost-race-read-landed-not-ours, on the real path (the ETH world of
// fixtures/AUD-TX-036-takeover.ts): T bought and armed (its allowance in place), a deliberate public
// buy of B accepted by the node and held unmined (the lender); T's anti-rug exit, dispatched through
// the real src/anti-rug/exitTrigger.ts, is lent the settling nonce and sends its sell as a Flashbots
// bundle on it. The first target block is mined without the bundle; the next block (a target the
// bundle still has) holds the lender's public transaction. Correct (D-57: "a lost race is never read
// as landed-not-ours"): the race is read as lost from chain truth, the sell is re-signed on the next
// nonce and lands, and the exit succeeds with no landed-not-ours. Every outcome is read within a
// bounded fake-time window (TAKEOVER_WINDOW_MS).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { stepFor } from '../harness/world';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { ETH_BLOCK_MS, TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from './fixtures/AUD-TX-036-takeover';

describe('AUD-TX-036: the Flashbots anti-rug taker reads a lost race as landed-not-ours', () => {
    it('flashbots-taker-lost-race-read-landed-not-ours: the lender\'s public transaction mines at the first target block + 1; the anti-rug sell is re-signed on the next nonce and the exit succeeds', { timeout: 300_000 }, async (ctx) => {
        const w = await heldTAndDeliberatePublic();
        const { sc } = w;
        const { node } = sc;
        const d = await dispatchEthAntiRug(w);
        const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
        await driveEth(sc, { forMs: 60_000, held: w.held, mode: 'miss', until: () => takers().length > 0 });
        const taker = takers()[0];
        if (!taker) throw new Error('setup: T\'s anti-rug sell was not sent as a bundle on the lent nonce');
        const firstTarget = taker.targetBlocks[0];
        // Setup facts (true under the bug and every fix): the bundle targets the next block and more.
        expect(node.head + 1).toBe(firstTarget);
        expect(taker.targetBlocks.length).toBeGreaterThan(1);
        // The first target block: no builder included the bundle.
        await stepFor(ETH_BLOCK_MS, 50);
        node.mine({ include: [] });
        // First target + 1 (a block the bundle still targets): the lender's public transaction mines.
        await stepFor(ETH_BLOCK_MS, 50);
        node.mine({ include: [w.publicSend.hash] });
        expect(node.statusOf(w.publicSend.hash)).toBe('mined');
        w.held.clear();
        await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        const resold = sellsSince(sc, d.from).filter((s) => s.tx.nonce === w.stuckNonce + 1 && node.statusOf(s.hash) === 'mined');

        knownBug(ctx, 'AUD-TX-036', {
            claim: 'flashbots-taker-lost-race-read-landed-not-ours',
            correct: { lostRace: true, soldOnNextNonce: true, exitSucceeded: true, landedNotOurs: 0 },
            observed: { lostRace: false, soldOnNextNonce: false, exitSucceeded: false, landedNotOurs: 1 },
            actual: {
                lostRace: opEntries('tx.takeover.lost-race').length > 0,
                soldOnNextNonce: resold.length === 1,
                exitSucceeded: d.result() === true,
                landedNotOurs: opEntries('mev.reconcile.landed-not-ours').length,
            },
            expectedPlain: 'A takeover bundle whose lender mines in a later target block is read as a lost race; the anti-rug sell is re-signed on the next nonce and the exit sells.',
            actualPlain: 'The bundle is decided after its first target block only; the lender mining one block later is read as landed-not-ours, the public fallback is skipped and nothing is sold.',
        });
    });
});
