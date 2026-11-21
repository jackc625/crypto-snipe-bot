// test/realpath/triage/AUD-TX-038.test.ts
// Phase 24 plan 24-26 Task 1 (AUD-TX-038, 24-REVIEW.md CR-16; D-57): the lost-race re-sign paths read
// the next nonce with provider.getTransactionCount(wallet, 'latest'), which ethers v6 answers from its
// 250 ms identical-request cache (src/utils/mevStrategies/passthrough.ts, flashbots.ts, bloxroute.ts).
// The Flashbots taker reads the wallet nonce once its bundle's first target block exists (the
// reconcile in signAndSubmit) and then the lender's receipts (priorHashMined); when the lender mines
// between those two reads, the race is read as lost within a few round trips, the cached read still
// answers the consumed nonce N, and the sell is re-signed on N, where it can never land.
//
// Claim lost-race-resign-reads-cached-nonce, on the real path (the ETH world of
// fixtures/AUD-TX-036-takeover.ts): T bought and armed (its allowance in place), a deliberate public buy
// of B accepted by the node and held unmined (the lender); T's anti-rug exit, dispatched through the real
// src/anti-rug/exitTrigger.ts, is lent the settling nonce and sends its sell as a Flashbots bundle on it.
// The first target block is mined without either. The taker's next wallet-nonce read is parked
// (FakeNode.hold) and answered with the nonce unconsumed; its next receipt read is parked, the
// lender's public transaction is mined, and the read is answered. The clock moves in 10 ms steps
// throughout, inside ethers' 250 ms request cache. Correct: the sell is re-signed on the next nonce
// (N + 1), lands, and the exit succeeds. Every outcome is read within TAKEOVER_WINDOW_MS.
// (Passthrough's site cannot be driven this way on the FakeNode: its taker is a same-nonce public
// replacement, after which the node never mines the lender's transaction.)
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { stepFor, stepUntilTrue } from '../harness/world';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { ETH_BLOCK_MS, TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from './fixtures/AUD-TX-036-takeover';

describe('AUD-TX-038: the lost-race re-sign reads the next nonce through the ethers request cache', () => {
    it('lost-race-resign-reads-cached-nonce: the lender mines between the taker nonce read and its receipt read; the taker re-signs on the next nonce and the exit sells', { timeout: 300_000 }, async (ctx) => {
        const w = await heldTAndDeliberatePublic();
        const { sc } = w;
        const { node } = sc;
        const d = await dispatchEthAntiRug(w);
        const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
        await driveEth(sc, { forMs: 60_000, held: w.held, mode: 'miss', until: () => takers().length > 0 });
        const taker = takers()[0];
        if (!taker) throw new Error('setup: the anti-rug sell of T was not sent as a bundle on the lent nonce');
        expect(node.head + 1).toBe(taker.targetBlocks[0]);
        let nonceArmed = false;
        let receiptArmed = false;
        const nonceHold = node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: () => nonceArmed });
        const receiptHold = node.hold('eth_getTransactionReceipt', { after: () => receiptArmed });
        // The first target block: no builder included the bundle, and the lender is still pending.
        await stepFor(ETH_BLOCK_MS, 50);
        node.mine({ include: [] });
        nonceArmed = true;
        await stepUntilTrue(() => nonceHold.parkedNow > 0, { what: 'the taker reading the wallet nonce after its first target block', stepMs: 10, maxSteps: 1_000 });
        nonceArmed = false;
        receiptArmed = true;
        // Answered with the nonce unconsumed.
        expect(node.minedCount(sc.wallet.address)).toBe(w.stuckNonce);
        nonceHold.release();
        await stepUntilTrue(() => receiptHold.parkedNow > 0, { what: 'the taker reading a receipt after its nonce read', stepMs: 10, maxSteps: 20 });
        receiptArmed = false;
        node.mine({ include: [w.publicSend.hash] });
        expect(node.statusOf(w.publicSend.hash)).toBe('mined');
        receiptHold.release();
        w.held.clear();
        await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        const resigned = sellsSince(sc, d.from).find((s) => s.hash !== taker.hash);

        knownBug(ctx, 'AUD-TX-038', {
            claim: 'lost-race-resign-reads-cached-nonce',
            correct: { resignedNonce: w.stuckNonce + 1, resignedMined: true, exitSucceeded: true },
            observed: { resignedNonce: w.stuckNonce, resignedMined: false, exitSucceeded: false },
            actual: {
                resignedNonce: resigned?.tx.nonce ?? null,
                resignedMined: resigned !== undefined && node.statusOf(resigned.hash) === 'mined',
                exitSucceeded: d.result() === true,
            },
            expectedPlain: 'After a lost race the taker reads the wallet nonce past the request cache, re-signs on the next nonce and the exit sells.',
            actualPlain: 'The cached read answers the consumed nonce; the sell is re-signed on it, cannot land, and the exit sells nothing.',
        });
    });
});
