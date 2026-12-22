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
// no bundle is ever included, and every public transaction of the wallet on that nonce (the lender's and
// any replacement of it) is kept out of blocks. The exit runs to its end, and the grant comes back
// unsettled from both of its acquisitions (its approval acquisition signs nothing: the allowance is in
// place). Then the base fee rises above the lender's maxFee (below the routine ceiling
// ETH_MAX_GAS_PRICE_GWEI) and blocks keep coming for 90 s of fake time. Correct: the dead bundle hash
// (its last target block passed) does not stop the lender's ladder, so the lender signs a same-nonce
// replacement at a valid bump.
//
// Converted to fixedBug with the fix: the Flashbots taker records its hash with its last target block, and
// past that block the hash no longer stops the lender's replacements. In the conversion the lender's
// replacements are held unmined like its first transaction, and are counted from the dispatch: the fixed
// ladder replaces once its wait bound passed, which can be before the base fee rises.
//
// Plan 24-27 (AUD-EXIT-032): the exit is no longer given up at the 60 s watchdog during its private attempt,
// so after the missed bundle it reaches its anti-rug public fallback, which is lent the settling nonce too
// (a third lend). The world answers that sell's pre-submit simulation with a router revert (the pool can no
// longer fill it; before, the read was unanswered because the fallback was never reached), so the fallback
// signs nothing, its grant comes back unused and the exit ends failed with the position held. The claim's
// correct lends and returns count that third acquisition: the old values ('antirug.approve,antirug.sell',
// 'unused,unused') were the CR-07 bug's own outcome, a fallback never reached.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { revertReason } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { stepFor, type Scenario } from '../harness/world.ts';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { ETH_BLOCK_MS, GWEI, TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic, senderOf } from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

/** The router's fee-on-transfer sell, the V2 public fallback's call (src/exitEngine.ts). */
const FOT_SELL_SIG = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

describe("AUD-TX-040: a dead Flashbots takeover hash turns off the lender's replacement ladder", () => {
    it(
        "dead-flashbots-taker-hash-stops-replacement-ladder: T's takeover bundle misses every target block and the exit ends; the base fee then rises above the lender's maxFee and the lender replaces its transaction",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const { node } = sc;
            const d = await dispatchEthAntiRug(w);
            const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
            const returned = () => opEntries('tx.takeover.returned');
            const exitEnded = () => recordedLogs().some((l) => l.obj?.op === 'exit.failed.held' || l.obj?.op === 'exit.full.failed');
            const wallet = sc.wallet.address.toLowerCase();
            const lenderTarget = String(w.publicSend.tx.to).toLowerCase();
            const lenderSends = () =>
                node.submitted.filter(
                    (s) => s.route === 'public' && s.tx.nonce === w.stuckNonce && senderOf(s) === wallet && String(s.tx.to).toLowerCase() === lenderTarget,
                );
            // The lender's first transaction and every replacement of it stay out of blocks.
            const heldLender = { has: (h: string) => w.held.has(h) || lenderSends().some((s) => s.hash === h) } as unknown as ReadonlySet<string>;
            // T's public fallback sell is refused by the router once the takeover bundle was sent (its own
            // simulation, before that, executes).
            sc.node.setRead(sc.dex.routerAddress, FOT_SELL_SIG, () => (takers().length > 0 ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x'));
            await driveEth(sc, {
                forMs: Math.max(TAKEOVER_WINDOW_MS, giveUpMs(sc) + 60_000),
                held: heldLender,
                mode: 'miss',
                until: () => d.settled() && exitEnded() && returned().length > 0,
            });
            // Setup facts: T took the lender's nonce over with a bundle, which never mined, and the grant came back.
            expect(takers().length).toBeGreaterThan(0);
            expect(takers().every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);
            expect(node.minedCount(sc.wallet.address)).toBe(w.stuckNonce);
            const lastTarget = Math.max(...takers().flatMap((s) => s.targetBlocks));
            // The base fee rises above the lender's maxFee; an empty block every 12 s for 90 s.
            const lenderMaxFee = must(w.publicSend.tx.maxFeePerGas, 'w.publicSend.tx.maxFeePerGas');
            const baseFee = lenderMaxFee + 5n * GWEI;
            const end = Date.now() + 90_000;
            let next = Date.now();
            while (Date.now() < end) {
                if (Date.now() >= next) {
                    node.mine({ include: [], baseFeePerGas: baseFee });
                    next = Date.now() + ETH_BLOCK_MS;
                }
                await stepFor(250, 50);
            }
            const replacements = lenderSends().filter((s) => s.hash !== w.publicSend.hash);

            // closes-finding: AUD-TX-040
            fixedBug(ctx, 'AUD-TX-040', {
                claim: 'dead-flashbots-taker-hash-stops-replacement-ladder',
                correct: {
                    headPastLastTarget: true,
                    lentTo: 'antirug.approve,antirug.sell,antirug.sell',
                    grantReturned: 'unused,unused,unused',
                    lenderReplaced: true,
                    replacedLogged: true,
                },
                actual: {
                    headPastLastTarget: node.head > lastTarget,
                    lentTo: opEntries('tx.takeover.lend')
                        .map((e) => String(e.takenBy))
                        .join(','),
                    grantReturned: returned()
                        .map((e) => String(e.status))
                        .join(','),
                    lenderReplaced: replacements.length > 0,
                    replacedLogged: opEntries('tx.replaced.stuck').length > 0,
                },
            });
            // Details: the exit reached its public fallback (lent the nonce, refused at its simulation, nothing
            // signed) and was not given up at its watchdog.
            expect(opEntries('exit.fallback.public.submit').map((e) => e.reason)).toEqual(['anti-rug']);
            expect(opEntries('antirug.exit.bounded-abort')).toEqual([]);
            expect(d.result()).toBe(false);
        },
    );
});

function giveUpMs(sc: Scenario): number {
    return sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug');
}
