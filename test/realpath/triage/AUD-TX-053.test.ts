// test/realpath/triage/AUD-TX-053.test.ts
// Phase 24 plan 24-31 Task 1 (AUD-TX-053; 24-REVIEW.md WR-73; card OD-54; rulings D-05, D-57, D-623): a taker hash
// that never reached the network keeps the lender's replacement ladder closed.
//
// The site: src/utils/mevStrategies/bloxroute.ts signAndRelay records a D-57 taker's hash with its lender
// (tk.recordSigned, :297) BEFORE the pre-submit simulation (:306-314). A simulation revert throws and nothing is
// relayed, but the hash stays in the lender's takeoverHashes (src/utils/txSettle.ts), so takerMayStillLand() stays
// true (a bloXroute hash has no last target block) and the settle never signs a replacement of its own again: when
// gas rises above the lender's bid, it is never replaced, never marked stuck and never alerted (D-05).
//
// Proof on the real path, claim reverted-taker-hash-closes-lender-ladder, BSC (the world of
// fixtures/AUD-TX-036-takeover.ts, AUD-TX-050's): T held and armed (its allowance in place); U sniped, mined and
// armed; U's routine stop-loss exit driven to its public fallback sell, held unmined (the lender). T's anti-rug exit,
// dispatched through the real src/anti-rug/exitTrigger.ts, is lent the settling nonce; T's router reverts every sell
// of T at its simulation (the pool can no longer fill it), so the private takeover and the public fallback's
// takeover both send nothing and the exit ends unsold. Then the node's gas price rises to 1.5x the lender's bid and
// blocks keep coming (the lender and any replacement of it held out of blocks). Correct (D-05): the lender's ladder
// replaces its transaction or marks the wallet stuck with [WALLET STUCK]. Today neither happens.
//
// Converted to fixedBug with the fix: the takeover payload has withdrawSigned(hash), called only where the transaction
// certainly did not reach the network (bloXroute's explicit relay refusal, passthrough's unambiguous node refusal,
// Flashbots' simulation refusals and explicit 'error' answer); bloXroute records its hash only after its simulation
// passed, as passthrough does, so a takeover that reverts there leaves nothing with the lender.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { recordedAlerts } from '../harness/capture.ts';
import { encodeResult, revertReason } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU, senderOf } from './fixtures/AUD-TX-036-takeover.ts';

/** PUBLIC_TX_WAIT_MS in test/.env.test: the settle's bound per send. */
const SETTLE_WAIT_MS = 60_000;

describe("AUD-TX-053: a taker hash that never reached the network keeps the lender's replacement ladder closed", () => {
    it(
        "reverted-taker-hash-closes-lender-ladder: T's takeover reverts at its bloXroute simulation; gas then rises above the lender's bid and the lender replaces or is marked stuck",
        { timeout: 300_000 },
        async (ctx) => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
            expect(sc.ctx.chain.gas.type).toBe('legacy');
            // T's router allowance is in place, so the anti-rug exit's first transaction is its sell.
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const { u, tradeId: uTradeId } = await heldU(sc);
            const r = await routineFallbackOfU(sc, u, uTradeId);
            await driveWallet(sc, { forMs: 6_000, held: r.held });
            const wallet = sc.wallet.address.toLowerCase();
            const uRouter = u.dex.routerAddress.toLowerCase();
            const lenderSends = () =>
                node.submitted.filter(
                    (s) => s.route === 'public' && s.tx.nonce === r.stuckNonce && senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === uRouter,
                );
            // The lender's first transaction and every replacement of it stay out of blocks.
            const holdIf = (s: { hash: string }): boolean => lenderSends().some((x) => x.hash === s.hash);
            // T's swap router reverts every sell of T at its simulation (private multicall and the fallback's).
            node.setRead(sc.dex.swapRouterAddress, 'multicall(uint256,bytes[])', revertReason('Too little received'));
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, {
                forMs: TAKEOVER_WINDOW_MS,
                held: r.held,
                holdIf,
                until: () => d.settled() && opEntries('tx.takeover.returned').length >= 2,
            });
            // Setup facts: T was lent the nonce, its takeover reverted at its simulation, nothing of T was sent, the exit ended unsold.
            expect(opEntries('tx.takeover.lend').length).toBeGreaterThanOrEqual(1);
            expect(opEntries('bloxroute.simulate.revert').length).toBeGreaterThanOrEqual(1);
            const tSends = node.submitted
                .slice(d.from)
                .filter((s) => senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
            expect(tSends).toEqual([]);
            expect(d.result()).toBe(false);
            const before = new Set(lenderSends().map((s) => s.hash));
            const alertFrom = recordedAlerts().length;
            // Gas rises to 1.5x the lender's bid; blocks keep coming for three settle bounds.
            const lenderBid = BigInt(r.fallback.tx.gasPrice ?? 0n);
            node.setFees({ gasPrice: (lenderBid * 3n) / 2n });
            await driveWallet(sc, { forMs: 3 * SETTLE_WAIT_MS, held: r.held, holdIf });
            const replaced = lenderSends().filter((s) => !before.has(s.hash)).length > 0;
            const stuckAlerted = recordedAlerts()
                .slice(alertFrom)
                .some((a) => String(a.message).includes('WALLET STUCK'));

            // closes-finding: AUD-TX-053
            fixedBug(ctx, 'AUD-TX-053', {
                claim: 'reverted-taker-hash-closes-lender-ladder',
                correct: { ladderActed: true },
                actual: { ladderActed: replaced || stuckAlerted },
            });
        },
    );
});
