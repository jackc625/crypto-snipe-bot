// test/realpath/triage/AUD-TX-056.test.ts
// Phase 24 plan 24-31 Task 6 (AUD-TX-056, 24-REVIEW.md CR-24; D-57, D-58, D-411): a Flashbots takeover attempt
// whose fan-out throws leaves the exit's broadcast handle holding the takeover hash with no lender hashes.
// src/utils/mevStrategies/flashbots.ts signAndSubmit writes broadcast.signedTxHash and submittedNonce (the takeover's
// hash at the lent nonce) before the raw multi-block fan-out; the lender's hashes reach the handle only through the
// SubmitResult after submit returns (lenderHashes, AUD-TX-051). A non-timeout fan-out error throws first, so the
// exit's no-double-sell guard (src/exitEngine.ts fullSellLocked's afterMiss, its one reconcile of the last private
// attempt) reconciles the takeover hash with no lender hashes, and a lender that mines there is read as
// landed-not-ours: the public fallback is skipped mid-rug (the CR-14 harm, AUD-TX-036).
//
// Claim fanout-throw-lender-read-landed-not-ours, on the real path (the ETH takeover world of AUD-TX-036.test.ts and
// AUD-TX-051.test.ts, fixtures/AUD-TX-036-takeover.ts): T bought and armed, its allowance in place; a deliberate
// public buy of a second token B settling at the wallet's next nonce (the lender), held unmined. T's anti-rug exit
// is dispatched through the real exit trigger and takes the lent nonce over with a Flashbots bundle: sendBundle
// succeeds, and the raw fan-out call for the next target block answers a JSON-RPC error. No builder includes the
// bundle. The lender mines in the next block. Correct (D-57: a lost race is never read as landed-not-ours): the
// guard reads the race as lost, does not skip the public fallback, and T's public fallback sell lands on the next
// nonce.
//
// Converted to fixedBug with the fix: signAndSubmit writes broadcast.lenderHashes (the grant's prior hashes on a
// takeover attempt, else none) wherever it writes signedTxHash and submittedNonce, before the fan-out can throw.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { stepFor } from '../harness/world.ts';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { ETH_BLOCK_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from './fixtures/AUD-TX-036-takeover.ts';

/** The fixed fake time the case drives after the lender mines. */
const AFTER_LENDER_MS = 150_000;

describe('AUD-TX-056: a Flashbots takeover whose fan-out throws leaves the guard without the lender hashes', () => {
    it(
        "fanout-throw-lender-read-landed-not-ours: the taker's fan-out for the next target block answers an error and the lender mines a block later; the guard reads a lost race and the public fallback sells on the next nonce",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const { node } = sc;
            // The taker's raw fan-out calls (eth_sendBundle with a builders list; the library's own sendBundle has
            // none), carrying a transaction at the lent nonce: the second one is for the next target block.
            const takerFanout = (c: { method: string; params: unknown } | undefined): boolean => {
                if (c === undefined || c.method !== 'eth_sendBundle' || !Array.isArray(c.params)) return false;
                const p = c.params[0] as { txs?: string[]; builders?: unknown } | undefined;
                return (
                    p !== undefined && p.builders !== undefined && Array.isArray(p.txs) && p.txs.length > 0 && Transaction.from(p.txs[0]).nonce === w.stuckNonce
                );
            };
            const fromCalls = node.callLog.length;
            const fanout = node.failNext('eth_sendBundle', {
                error: { code: -32000, message: 'relay: builder refused the bundle' },
                after: () => takerFanout(node.callLog.at(-1)) && node.callLog.slice(fromCalls).filter(takerFanout).length === 2,
            });
            const d = await dispatchEthAntiRug(w);
            const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
            await driveEth(sc, { forMs: 60_000, held: w.held, mode: 'miss', until: () => fanout.fired === 1 });
            const taker = takers()[0];
            if (!taker) throw new Error("setup: T's anti-rug sell was not sent as a bundle on the lent nonce");
            // Setup facts: sendBundle succeeded (the bundle reached the relay for its first target) and the fan-out for
            // the next target block answered the error.
            expect(taker.targetBlocks.length).toBeGreaterThan(0);
            expect(fanout.fired).toBe(1);
            // The next block: the lender's public transaction mines; no builder includes the bundle.
            await stepFor(ETH_BLOCK_MS, 50);
            node.mine({ include: [w.publicSend.hash] });
            expect(node.statusOf(w.publicSend.hash)).toBe('mined');
            w.held.clear();
            await driveEth(sc, { forMs: AFTER_LENDER_MS, held: w.held, mode: 'miss' });
            // The private attempt ended on the fan-out error.
            expect(opEntries('exit.private.not-landed').some((e) => String(e.err).includes('Flashbots eth_sendBundle error'))).toBe(true);
            const fallbackSold = sellsSince(sc, d.from).filter(
                (s) => s.route === 'public' && s.tx.nonce === w.stuckNonce + 1 && node.statusOf(s.hash) === 'mined',
            );

            // closes-finding: AUD-TX-056
            fixedBug(ctx, 'AUD-TX-056', {
                claim: 'fanout-throw-lender-read-landed-not-ours',
                correct: { guardLostRace: true, fallbackSold: true, fallbackSkipped: 0 },
                actual: {
                    guardLostRace: opEntries('exit.fallback.lost-race').length > 0,
                    fallbackSold: fallbackSold.length === 1,
                    fallbackSkipped: opEntries('exit.fallback.failsafe.inconclusive').length,
                },
            });
        },
    );
});
