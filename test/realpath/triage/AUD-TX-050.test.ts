// test/realpath/triage/AUD-TX-050.test.ts
// Phase 24 plan 24-26 slice 3 (AUD-TX-050, the bloXroute half of 24-REVIEW.md CR-14; D-57, D-58; operator
// ruling D-404): the bloXroute anti-rug taker decides a takeover race from chain truth for one confirm
// window (src/utils/mevStrategies/bloxroute.ts decideTakeover), then returns 'open' with the grant
// unsettled. The shared helper's reconcile window that follows (src/utils/mevStrategies/reconciliation.ts
// submitWithReconciliation, reconcileInclusion) does not know the lender's hashes: a lender that mines in
// that window advances the nonce with no receipt for the taker's hash, which is reported landed-not-ours.
// The anti-rug exit's single private attempt throws, the no-double-sell guard reads the private inclusion
// as inconclusive and skips the public fallback, and the anti-rug sell is not made.
//
// Claim bloxroute-taker-lender-mined-after-window-read-landed-not-ours, on the real path (the BSC world of
// fixtures/AUD-TX-036-takeover.ts, AUD-TX-002's AUD-EXIT-009 bloXroute case): T held and armed (its
// allowance in place); U sniped, mined and armed; U's routine stop-loss exit driven to its public fallback
// sell, held unmined (the lender). T's anti-rug exit, dispatched through the real src/anti-rug/exitTrigger.ts,
// is lent the settling nonce and relays its sell through bloXroute on it; the relay transaction is kept out
// of blocks. Once the taker's confirm window has ended (tx.takeover.not-landed), the lender's public
// transaction mines, inside the helper's reconcile window. Correct (D-57: "a lost race is never read as
// landed-not-ours"): the race is read as lost from chain truth, the sell is re-signed on the next nonce and
// lands, with no landed-not-ours and no public fallback skipped by the no-double-sell guard. Every outcome is
// read within a bounded fake-time window (TAKEOVER_WINDOW_MS). The dispatch's own result is not a claim: when
// the case was written, a lender that mined after the 45 s confirm window put the re-signed sell's block past
// the 60 s anti-rug watchdog, which ended the dispatch as failed while the sell went on and landed; since plan
// 24-27 (AUD-EXIT-032) the anti-rug exit gives up at its own ladder bound and the dispatch reports the sale.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { stepFor } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { BLOCK_MS, TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU, senderOf } from './fixtures/AUD-TX-036-takeover.ts';

describe('AUD-TX-050: the bloXroute anti-rug taker reads a lender that mines after its confirm window as landed-not-ours', () => {
    it(
        "bloxroute-taker-lender-mined-after-window-read-landed-not-ours: the lender's public transaction mines after the taker's confirm window; the anti-rug sell is re-signed on the next nonce and lands",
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
            // The taker's confirm window ends with neither transaction in a block (the grant stays unsettled).
            await driveWallet(sc, { forMs: 90_000, held: r.held, until: () => opEntries('tx.takeover.not-landed').length > 0 });
            expect(opEntries('tx.takeover.not-landed').length).toBe(1);
            expect(opEntries('mev.reconcile.landed-not-ours').length).toBe(0);
            // The next block, inside the helper's reconcile window: the lender's public transaction mines.
            await stepFor(BLOCK_MS.bsc, 50);
            node.mine({ include: [r.fallback.hash] });
            expect(node.statusOf(r.fallback.hash)).toBe('mined');
            r.held.delete(r.fallback.hash);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });
            const resold = tSells().filter((s) => s.tx.nonce === r.stuckNonce + 1 && node.statusOf(s.hash) === 'mined');

            // closes-finding: AUD-TX-050
            fixedBug(ctx, 'AUD-TX-050', {
                claim: 'bloxroute-taker-lender-mined-after-window-read-landed-not-ours',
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
