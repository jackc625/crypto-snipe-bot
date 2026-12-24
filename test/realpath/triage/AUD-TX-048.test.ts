// test/realpath/triage/AUD-TX-048.test.ts
// Phase 24 plan 24-26 Task 1 (AUD-TX-048, 24-REVIEW.md IN-24; D-57): a takeover payload's `hashes` is a
// snapshot taken when the settle lends its nonce (src/utils/txSettle.ts payloadFor). A taker that signed
// on the lent nonce and left the grant unsettled (for example a Flashbots fanout error after sendBundle)
// records its hash with the lender (recordSigned), but the next taker of that nonce, whether the grant
// passes to it straight from the first taker or the lender lends again, gets the lender's hashes only. If
// the first taker's transaction lands, the next taker cannot tell a lost race from a foreign consumer and
// reads landed-not-ours.
//
// Claim next-taker-misses-first-taker-hash, on the real path (the ETH world of
// fixtures/AUD-TX-036-takeover.ts): T bought and armed (its allowance in place), a deliberate public buy
// of B accepted by the node and held unmined (the lender). A first taker queues on the graph's own
// withNonceLock in the priority lane as an anti-rug sell (the test's stand-in for an anti-rug taker whose
// send errored after its transaction went out): it is lent the nonce, signs a transfer on it at the
// replacement bump, records the hash through the grant, sends it, and returns with the grant unsettled
// once T's anti-rug exit (the real src/anti-rug/exitTrigger.ts dispatch) is queued behind it. T's exit
// then takes the nonce and sends its sell as a Flashbots bundle on it; the first taker's transaction is
// mined in the bundle's first target block. Correct: T's exit reads that as a lost race (the first
// taker's hash is one of its prior hashes), re-signs its sell on the next nonce, and sells. Every
// outcome is read within TAKEOVER_WINDOW_MS.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { keccak256 } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { stepFor, stepUntilTrue } from '../harness/world.ts';
import { sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { ETH_BLOCK_MS, TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from './fixtures/AUD-TX-036-takeover.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const TARGET = labelAddress('aud-tx-048.first-taker');

describe("AUD-TX-048: the next taker of a returned unsettled grant does not see the first taker's hash", () => {
    it(
        "next-taker-misses-first-taker-hash: a first taker signs on the lent nonce and leaves the grant unsettled; its transaction mines while T's anti-rug sell holds the nonce, and T re-signs on the next nonce and sells",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const { node } = sc;
            const wallet = sc.wallet.address;
            const withNonceLock = await graphWithNonceLock();
            const lockMod = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            const settleMod = await import('../../../src/submission/txSettle.ts');

            // The first taker: lent the nonce, it signs and sends one transaction on it and leaves the grant unsettled.
            let firstHash: string | null = null;
            let firstNonce: number | null = null;
            let firstDone = false;
            const first = withNonceLock(
                sc.ctx.chain.name,
                wallet,
                async () => {
                    const scope = lockMod.currentNonceLockScope(sc.ctx.chain.name, wallet);
                    const grant = scope?.takeoverGrant() ?? null;
                    const payload = settleMod.takeoverPayloadOf(grant);
                    if (scope === null || grant === null || payload === null) throw new Error('setup: the first taker was not lent the settling nonce');
                    const prev = payload.previousBid as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
                    const raw = await sc.wallet.signTransaction({
                        type: 2,
                        chainId: sc.ctx.chain.chainId,
                        nonce: grant.nonce,
                        to: TARGET,
                        value: 0n,
                        gasLimit: 21_000n,
                        maxFeePerGas: (prev.maxFeePerGas * 12n) / 10n,
                        maxPriorityFeePerGas: (prev.maxPriorityFeePerGas * 12n) / 10n,
                    });
                    firstHash = keccak256(raw);
                    firstNonce = grant.nonce;
                    payload.recordSigned(firstHash, grant.nonce);
                    // Kept out of every block until the test mines it.
                    w.held.add(firstHash);
                    await sc.ctx.httpProvider.broadcastTransaction(raw);
                    // It returns (the grant unsettled) once T's anti-rug exit waits behind it.
                    const end = Date.now() + 60_000;
                    while (scope.priorityWaiterOps().length === 0 && Date.now() < end) await new Promise<void>((r) => setTimeout(r, 50));
                },
                { lane: 'priority', op: 'antirug.sell' },
            );
            first.then(
                () => (firstDone = true),
                () => (firstDone = true),
            );
            await driveEth(sc, { forMs: 30_000, held: w.held, mode: 'miss', until: () => firstHash !== null });
            const firstTx = readNow(() => firstHash);
            if (firstTx === null) throw new Error('setup: the first taker did not sign');
            // Setup facts: the first taker signed on the lender's nonce, its hash reached the lender.
            expect(firstNonce).toBe(w.stuckNonce);
            expect(opEntries('nonce.lock.lent').map((e) => e.taker)).toEqual(['antirug.sell']);
            const d = await dispatchEthAntiRug(w);
            const takers = () => sellsSince(sc, d.from).filter((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce);
            await driveEth(sc, { forMs: 60_000, held: w.held, mode: 'miss', until: () => firstDone && takers().length > 0 });
            const taker = takers()[0];
            if (!taker) throw new Error('setup: the anti-rug sell of T was not sent as a bundle on the lent nonce');
            expect(node.head + 1).toBe(taker.targetBlocks[0]);
            // The bundle's first target block: the first taker's transaction mines in it, the bundle does not.
            await stepFor(ETH_BLOCK_MS, 50);
            node.mine({ include: [firstTx] });
            expect(node.statusOf(firstTx)).toBe('mined');
            w.held.clear();
            await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
            await stepUntilTrue(() => d.settled(), { what: "T's anti-rug exit ending", maxSteps: 1_000 });
            const resold = sellsSince(sc, d.from).filter((s) => s.tx.nonce === w.stuckNonce + 1 && node.statusOf(s.hash) === 'mined');

            // closes-finding: AUD-TX-048
            fixedBug(ctx, 'AUD-TX-048', {
                claim: 'next-taker-misses-first-taker-hash',
                correct: { lostRace: true, soldOnNextNonce: true, exitSucceeded: true, landedNotOurs: 0 },
                actual: {
                    lostRace: opLogged('tx.takeover.lost-race'),
                    soldOnNextNonce: resold.length === 1,
                    exitSucceeded: d.result() === true,
                    landedNotOurs: opEntries('mev.reconcile.landed-not-ours').length,
                },
            });
        },
    );
});
