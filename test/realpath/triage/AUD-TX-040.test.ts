// test/realpath/triage/AUD-TX-040.test.ts
// Phase 24 plan 24-26 Task 4 (AUD-TX-040, 24-REVIEW.md WR-25; D-05, D-57): the settle helper
// (src/utils/txSettle.ts settleUnderLock) records every hash a taker signs on its lent nonce
// (recordSigned) and, once a grant came back with any taker hash recorded, never signs a replacement of
// its own again ("never outbid a taker"). A Flashbots bundle transaction that missed every target block
// can never land, yet it closes the lender's D-05 ladder for the rest of the settle: if the base fee
// climbs above the lender's maxFee, there is no replacement, no stuck mark and no alert.
//
// Claim dead-flashbots-taker-hash-stops-replacement-ladder, on the real path (the ETH world of
// fixtures/AUD-TX-036-takeover.ts): T bought and armed (its allowance in place), a deliberate public buy
// of B accepted by the node and held unmined (the lender). T's anti-rug exit (the real
// src/anti-rug/exitTrigger.ts dispatch) is lent the nonce and sends its sell as a Flashbots bundle on it;
// no bundle is ever included. The exit runs to its end, and the grant comes back unsettled from both of
// its acquisitions (its approval acquisition signs nothing: the allowance is in place). Then the base fee rises above the lender's maxFee (below the routine
// ceiling ETH_MAX_GAS_PRICE_GWEI) and blocks keep coming for 90 s of fake time. Correct: the dead bundle
// hash (its last target block passed) does not stop the lender's ladder, so the lender signs a
// same-nonce replacement at a valid bump.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { stepFor } from '../harness/world';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { ETH_BLOCK_MS, GWEI, TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic, walletPublicSends } from './fixtures/AUD-TX-036-takeover';

describe('AUD-TX-040: a dead Flashbots takeover hash turns off the lender\'s replacement ladder', () => {
    it('dead-flashbots-taker-hash-stops-replacement-ladder: T\'s takeover bundle misses every target block and the exit ends; the base fee then rises above the lender\'s maxFee and the lender replaces its transaction', { timeout: 300_000 }, async (ctx) => {
        const w = await heldTAndDeliberatePublic();
        const { sc } = w;
        const { node } = sc;
        const d = await dispatchEthAntiRug(w);
        const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
        const returned = () => opEntries('tx.takeover.returned');
        const exitEnded = () => recordedLogs().some((l) => l.obj?.op === 'exit.failed.held' || l.obj?.op === 'exit.full.failed');
        await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'miss', until: () => d.settled() && exitEnded() && returned().length > 0 });
        // Setup facts: T took the lender's nonce over with a bundle, which never mined, and the grant came back.
        expect(takers().length).toBeGreaterThan(0);
        expect(takers().every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(node.minedCount(sc.wallet.address)).toBe(w.stuckNonce);
        const lastTarget = Math.max(...takers().flatMap((s) => s.targetBlocks));
        // The base fee rises above the lender's maxFee; an empty block every 12 s for 90 s.
        const lenderMaxFee = w.publicSend.tx.maxFeePerGas!;
        const baseFee = lenderMaxFee + 5n * GWEI;
        const fromSubmit = node.submitted.length;
        const end = Date.now() + 90_000;
        let next = Date.now();
        while (Date.now() < end) {
            if (Date.now() >= next) {
                node.mine({ include: [], baseFeePerGas: baseFee });
                next = Date.now() + ETH_BLOCK_MS;
            }
            await stepFor(250, 50);
        }
        const replacements = walletPublicSends(sc, fromSubmit).filter((s) => s.tx.nonce === w.stuckNonce);

        knownBug(ctx, 'AUD-TX-040', {
            claim: 'dead-flashbots-taker-hash-stops-replacement-ladder',
            correct: { headPastLastTarget: true, lentTo: 'antirug.approve,antirug.sell', grantReturned: 'unused,unused', lenderReplaced: true, replacedLogged: true },
            observed: { headPastLastTarget: true, lentTo: 'antirug.approve,antirug.sell', grantReturned: 'unused,unused', lenderReplaced: false, replacedLogged: false },
            actual: {
                headPastLastTarget: node.head > lastTarget,
                lentTo: opEntries('tx.takeover.lend').map((e) => String(e.takenBy)).join(','),
                grantReturned: returned().map((e) => String(e.status)).join(','),
                lenderReplaced: replacements.length > 0,
                replacedLogged: opEntries('tx.replaced.stuck').length > 0,
            },
            expectedPlain: 'A Flashbots taker hash whose last target block passed cannot land, so it does not stop the lender: with the base fee above its maxFee the lender signs a same-nonce replacement.',
            actualPlain: 'The dead bundle hash closes the lender\'s replacement branch: the lender never replaces, marks nothing stuck and sends no alert.',
        });
    });
});
