// test/realpath/triage/AUD-TX-037.test.ts
// Phase 24 plan 24-26 Task 2 (AUD-TX-037, 24-REVIEW.md CR-15; D-257): every chain context signs with the
// same key, and the wallet nonce lock is keyed by the address only, so the ETH, BSC, Base and Arbitrum
// operations of the wallet share one lock. A settle on chain A lends its nonce (D-57) to any queued
// priority waiter whose op name is takeover-eligible: an anti-rug op of chain B is handed chain A's nonce,
// its fee bid and ceilings, and waits on a grant meant for another chain's nonce space.
//
// Claim cross-chain-op-lent-the-settling-nonce, on the real path (the ETH world of
// fixtures/AUD-TX-036-takeover.ts): T bought and armed, a deliberate public buy of B accepted by the ETH
// node and held unmined (the lender, settling under the wallet lock). A BSC anti-rug sell op of the same
// wallet queues on the graph's own withNonceLock in the priority lane (the test's stand-in for the BSC
// chain's anti-rug exit; it signs nothing). Correct (D-257, one lock per chain): the BSC op runs on its
// own chain's lock at once, is lent nothing, and its body sees no takeover grant. Every outcome is read
// within 30 s of fake time; the ETH buy is then landed so its settle ends.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { driveEth, heldTAndDeliberatePublic } from './fixtures/AUD-TX-036-takeover.ts';

describe("AUD-TX-037: the takeover lends one chain's settling nonce to another chain's anti-rug op", () => {
    it(
        'cross-chain-op-lent-the-settling-nonce: an ETH public buy settles under the wallet lock and a BSC anti-rug op of the same wallet queues; the BSC op runs on its own lock, lent nothing',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndDeliberatePublic();
            const { sc } = w;
            const wallet = sc.wallet.address;
            const withNonceLock = await graphWithNonceLock();
            const lockMod = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            const settleMod = await import('../../../src/submission/txSettle.ts');
            const lentFrom = opEntries('nonce.lock.lent').length;

            // The BSC chain's anti-rug op of the same wallet: it records what its body was handed and returns.
            let ran = false;
            let grantSeen = false;
            // Held on an object: the compiler does not narrow a property from its initializer, so the
            // assignments in the callback below keep the declared types (no cast, 26-REVIEW IN-01).
            const seen: { grantChain: string | null; ethBuyStillSettling: boolean | null } = { grantChain: null, ethBuyStillSettling: null };
            const bscOp = withNonceLock(
                'bsc',
                wallet,
                async () => {
                    ran = true;
                    seen.ethBuyStillSettling = w.buyResult() === undefined;
                    const grant = lockMod.currentNonceLockScope('bsc', wallet)?.takeoverGrant() ?? null;
                    grantSeen = grant !== null;
                    seen.grantChain = settleMod.takeoverPayloadOf(grant)?.chain ?? null;
                },
                { lane: 'priority', op: 'antirug.sell' },
            );
            let bscDone = false;
            bscOp.then(
                () => (bscDone = true),
                () => (bscDone = true),
            );
            await driveEth(sc, { forMs: 30_000, held: w.held, mode: 'miss', until: () => bscDone });
            const lentTo = opEntries('nonce.lock.lent')
                .slice(lentFrom)
                .map((e) => e.taker);
            const snapshot = { ran, ethBuyStillSettling: seen.ethBuyStillSettling, lentTo, grantSeen, grantChain: seen.grantChain };
            // Tidy: the ETH buy lands, so its settle ends and the wallet lock is released.
            w.held.clear();
            await driveEth(sc, { forMs: 120_000, held: w.held, mode: 'land', until: () => w.buyResult() !== undefined });

            // closes-finding: AUD-TX-037
            fixedBug(ctx, 'AUD-TX-037', {
                claim: 'cross-chain-op-lent-the-settling-nonce',
                correct: { ran: true, ethBuyStillSettling: true, lentTo: [], grantSeen: false, grantChain: null },
                actual: snapshot,
            });
        },
    );
});
