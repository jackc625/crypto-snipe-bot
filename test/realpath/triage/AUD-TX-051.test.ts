// test/realpath/triage/AUD-TX-051.test.ts
// Phase 24 plan 24-26 slice 4 (AUD-TX-051, the late-lender sibling of AUD-TX-036 and AUD-TX-050; D-57, D-58;
// operator ruling D-411): after an anti-rug takeover attempt ends with the grant unsettled, two later
// reconcile windows still do not know the lender's hashes, so a lender (the settling transaction the taker
// races) that mines there is read as landed-not-ours and the anti-rug sell is not made in this dispatch:
//   1. The exit's no-double-sell guard (src/exitEngine.ts executeFullSell, its reconcileInclusion on the last
//      private attempt before the public fallback), on both relays: it reads the nonce advance as an
//      inconclusive private inclusion (exit.fallback.failsafe.inconclusive) and skips the public fallback.
//   2. The Flashbots taker's attempt that ended with its bundle past its last target block
//      (src/utils/mevStrategies/flashbots.ts submit, tx.takeover.not-landed): it returns the attempt without
//      the lender's hashes, so the shared helper's reconcile window after it reports landed-not-ours.
//
// Claim guard-window-lender-mined-read-inconclusive (BSC, the world of AUD-TX-050.test.ts): T's anti-rug sell
// is relayed through bloXroute on the lent nonce and kept out of blocks; the lender (U's routine public
// fallback sell) is held through the taker's confirm window and the helper's reconcile window, and mines once
// the private attempt has ended (the second exit.private.not-landed: the first is U's routine exit), inside
// the guard's window. Correct (D-57: "a lost race is never read as landed-not-ours"): the guard reads the race
// as lost, does not skip the public fallback, and the anti-rug sell goes out on the next nonce and lands. The
// ETH guard runs the same code. The case runs at the default watchdog: since plan 24-27 (AUD-EXIT-032) the
// anti-rug exit gives up at its own ladder bound, with WATCHDOG_BUDGET_MS as its floor, so the guard's window
// (two confirm windows after the taker signed) and the public fallback are reached in this dispatch.
//
// Claim flashbots-after-last-target-lender-read-landed-not-ours (ETH, the world of
// AUD-TX-036.test.ts): T's anti-rug sell goes out as a Flashbots bundle on the lent nonce and no builder
// includes it; the lender (a deliberate public buy of B) is held until the bundle is past its last target
// block (tx.takeover.not-landed), then mines inside the helper's reconcile window. Correct: the race is read
// as lost, the sell is re-signed on the next nonce and lands, with no landed-not-ours and no public fallback
// skipped.
//
// Both cases drive a fixed fake time (150 s) after the lender mines rather than until the dispatch settles, and
// the dispatch's own result is not a claim. When the cases were written the Flashbots case's lender mined past
// the 60 s anti-rug watchdog, which ended the dispatch as failed while the exit went on under the lock and its
// re-signed sell landed (D-406); since plan 24-27 (AUD-EXIT-032) the dispatch outlives the exit.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { stepFor } from '../harness/world.ts';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import {
    ETH_BLOCK_MS,
    dispatchEthAntiRug,
    dispatchExit,
    driveEth,
    driveWallet,
    heldT,
    heldTAndDeliberatePublic,
    heldU,
    routineFallbackOfU,
    senderOf,
} from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

/** The fixed fake time each case drives after the lender mines (see the header). */
const AFTER_LENDER_MS = 150_000;

describe('AUD-TX-051: later reconcile windows read a late lender as landed-not-ours', () => {
    it(
        "guard-window-lender-mined-read-inconclusive: the lender mines inside the no-double-sell guard's window (BSC); the guard reads a lost race and the anti-rug sell goes out on the next nonce",
        { timeout: 300_000 },
        async (ctx) => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
            // T's router allowance is in place, so the anti-rug exit's first transaction is its sell.
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const { u, tradeId: uTradeId } = await heldU(sc);
            const r = await routineFallbackOfU(sc, u, uTradeId);
            await driveWallet(sc, { forMs: 6_000, held: r.held });
            const notLandedBefore = opEntries('exit.private.not-landed').length;
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            const wallet = sc.wallet.address.toLowerCase();
            const tSells = () =>
                node.submitted.slice(d.from).filter((s) => senderOf(s) === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
            const isTaker = (s: { route: string; tx: { nonce: number; to?: string | null; from?: string | null } }) =>
                s.route === 'bloxroute' && s.tx.nonce === r.stuckNonce && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase();
            // The taker's relay transaction is kept out of blocks (held from the block it first appears in).
            await driveWallet(sc, { forMs: 60_000, held: r.held, until: () => tSells().some(isTaker), holdIf: (s) => isTaker(s) });
            const taker = tSells().find(isTaker);
            if (!taker) throw new Error("setup: T's anti-rug sell was not relayed through bloXroute on the lent nonce");
            r.held.add(taker.hash);
            // The taker's confirm window and the helper's reconcile window end with neither transaction in a block:
            // the private attempt ends (T's exit.private.not-landed) and the guard starts. Plan 24-31 (AUD-EXIT-050,
            // D-625): the guard has no window of its own any more, only one reconcile (window 0) under the lock, so the
            // lender mines at that reconcile: the guard's wallet nonce read is parked, the lender mines, and the read goes on.
            const guardNonceRead = node.hold('eth_getTransactionCount', {
                to: sc.wallet.address,
                after: () => opEntries('exit.private.not-landed').length > notLandedBefore,
            });
            await driveWallet(sc, { forMs: 180_000, held: r.held, until: () => guardNonceRead.parkedNow > 0 });
            expect(opEntries('tx.takeover.not-landed').length).toBe(1);
            expect(opEntries('exit.private.not-landed').length).toBe(notLandedBefore + 1);
            expect(opEntries('mev.reconcile.landed-not-ours').length).toBe(0);
            // At the guard's reconcile: the lender's public transaction mines.
            node.mine({ include: [r.fallback.hash] });
            expect(node.statusOf(r.fallback.hash)).toBe('mined');
            r.held.delete(r.fallback.hash);
            guardNonceRead.release();
            await driveWallet(sc, { forMs: AFTER_LENDER_MS, held: r.held });
            const resold = tSells().filter((s) => s.tx.nonce === r.stuckNonce + 1 && node.statusOf(s.hash) === 'mined');

            // closes-finding: AUD-TX-051
            fixedBug(ctx, 'AUD-TX-051', {
                claim: 'guard-window-lender-mined-read-inconclusive',
                correct: { guardLostRace: true, soldOnNextNonce: true, fallbackSkipped: 0, landedNotOurs: 0 },
                actual: {
                    guardLostRace: opEntries('exit.fallback.lost-race').length > 0,
                    soldOnNextNonce: resold.length === 1,
                    fallbackSkipped: opEntries('exit.fallback.failsafe.inconclusive').length,
                    landedNotOurs: opEntries('mev.reconcile.landed-not-ours').length,
                },
            });
        },
    );

    it(
        "flashbots-after-last-target-lender-read-landed-not-ours: the lender mines after the bundle's last target block (ETH); the race is read as lost and the anti-rug sell is re-signed on the next nonce",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const { node } = sc;
            const d = await dispatchEthAntiRug(w);
            const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
            await driveEth(sc, { forMs: 60_000, held: w.held, mode: 'miss', until: () => takers().length > 0 });
            const taker = takers()[0];
            if (!taker) throw new Error("setup: T's anti-rug sell was not sent as a bundle on the lent nonce");
            // Setup fact (true under the bug and every fix): the bundle targets more than one block.
            expect(taker.targetBlocks.length).toBeGreaterThan(1);
            // No builder includes the bundle and the lender stays held: the bundle is past its last target block.
            await driveEth(sc, { forMs: 120_000, held: w.held, mode: 'miss', until: () => opEntries('tx.takeover.not-landed').length > 0 });
            expect(opEntries('tx.takeover.not-landed').length).toBe(1);
            expect(node.head).toBeGreaterThanOrEqual(
                must(taker.targetBlocks[taker.targetBlocks.length - 1], 'taker.targetBlocks[taker.targetBlocks.length - 1]'),
            );
            // The next block, inside the helper's reconcile window: the lender's public transaction mines.
            await stepFor(ETH_BLOCK_MS, 50);
            node.mine({ include: [w.publicSend.hash] });
            expect(node.statusOf(w.publicSend.hash)).toBe('mined');
            w.held.clear();
            await driveEth(sc, { forMs: AFTER_LENDER_MS, held: w.held, mode: 'land' });
            const resold = sellsSince(sc, d.from).filter((s) => s.tx.nonce === w.stuckNonce + 1 && node.statusOf(s.hash) === 'mined');

            // closes-finding: AUD-TX-051
            fixedBug(ctx, 'AUD-TX-051', {
                claim: 'flashbots-after-last-target-lender-read-landed-not-ours',
                correct: { lostRace: true, soldOnNextNonce: true, fallbackSkipped: 0, landedNotOurs: 0 },
                actual: {
                    lostRace: opEntries('tx.takeover.lost-race').length > 0,
                    soldOnNextNonce: resold.length === 1,
                    fallbackSkipped: opEntries('exit.fallback.failsafe.inconclusive').length,
                    landedNotOurs: opEntries('mev.reconcile.landed-not-ours').length,
                },
            });
        },
    );
});
