// test/realpath/triage/AUD-EXIT-054.test.ts
// Phase 28 plan 28-16 (NAC-7, AC-25; found by the exitInclusionLadder rewrite): the V2 public fallback signs its
// swap on the nonce its own approval just used when the approval's receipt is seen at the settle helper's first read.
//
// src/exit/publicFallbackV2.steps.ts sends the fallback approval with Contract.send (ethers populates the nonce from
// eth_getTransactionCount(wallet, 'pending')), settles it (src/submission/txSettle.ts reads the latest nonce and the
// receipt at once, before any poll delay), takes the floor again, then populates the swap with
// ctx.wallet.populateTransaction, which asks for the same 'pending' count. ethers v6 AbstractProvider answers an
// identical request from its request cache for 250 ms (cacheTimeout), so when the approval is mined and seen within
// 250 ms of its own nonce read the swap gets the approval's nonce: the node refuses it (nonce too low), and the exit
// fails held (exit.full.failed, exit.failed.held) and is retried on a later cycle. A chain whose receipt is available
// at the first read after sending (a sequencer chain such as Arbitrum, 250 ms blocks) meets that condition.
//
// The scenario: a real ETH V2 position, bought and armed; a routine trailing-stop exit whose two private attempts
// miss; the router allowance in place for the private sell and gone at the fallback until a public approval is mined;
// a test op holds the wallet lock from the private sell's miss for 30 s, so the fallback approval runs at once on its
// release; every public transaction of the wallet is mined in the next 50 ms step (driveChain), so the approval's
// receipt is there at the settle helper's first read. Correct: the swap is signed on the next nonce, mines, and the
// exit sells. (Found by the 28-16 rewrite of the inclusion ladder's lock case; without the held lock the harness's
// 50 ms steps happened to put the swap's nonce read past the 250 ms window.)
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { MaxUint256 } from 'ethers';
import { describe, it } from 'vitest';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';

describe('AUD-EXIT-054: the V2 public fallback swap reuses its approval nonce when the approval is seen at once', () => {
    it(
        'fallback-swap-signed-on-approval-nonce: an approval mined and seen within 250 ms leaves the swap on the same nonce, refused, and the exit fails',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const publicApprovals = () =>
                approvalsSubmitted(sc).filter((a) => a.route === 'public' && sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit);
            const publicApprovalMined = (): boolean => publicApprovals().some((a) => sc.node.isMined(a.hash));
            sc.node.setRead(sc.token, 'allowance(address,address)', () =>
                encodeResult(['uint256'], [opLogged('exit.fallback.public.submit', fromLog) && !publicApprovalMined() ? 0n : MaxUint256]),
            );
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'trailing-stop', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-054')
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            // A test op queued on the wallet lock while the private sell holds it takes the lock when the private sell
            // misses; the fallback's approval waits behind it and runs at once when it releases (the timing that puts the
            // approval's nonce read, its receipt and the swap's nonce read inside one 250 ms window here).
            await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length > 0, what: 'the first private attempt' });
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            void withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'triage.holder' });
            await driveChain(sc, {
                mode: 'miss',
                until: () => nonceLockHolderOp(sc.chain, sc.wallet.address) === 'triage.holder',
                what: 'the test op taking the lock',
            });
            await stepFor(30_000, 100);
            release();
            await driveChain(sc, { mode: 'miss', until: () => result !== undefined, what: 'the trailing-stop exit ending' });

            const approvalNonce = publicApprovals().find((a) => sc.node.isMined(a.hash))?.nonce ?? null;
            const fallbackRow = sc.graph.db
                .prepare("SELECT signed_hashes FROM exit_attempts WHERE trade_id = ? AND kind = 'fallback' ORDER BY id")
                .get(pos.tradeId) as { signed_hashes: string } | undefined;
            const swapNonce = fallbackRow === undefined ? null : ((JSON.parse(fallbackRow.signed_hashes) as Array<{ nonce: number }>)[0]?.nonce ?? null);
            knownBug(ctx, 'AUD-EXIT-054', {
                claim: 'fallback-swap-signed-on-approval-nonce',
                correct: { approvalMined: true, swapNonceAfterApproval: 1, swapMined: true, exitResult: true, buyRow: 'sold' },
                observed: { approvalMined: true, swapNonceAfterApproval: 0, swapMined: false, exitResult: false, buyRow: 'pending' },
                actual: {
                    approvalMined: approvalNonce !== null,
                    swapNonceAfterApproval: approvalNonce !== null && swapNonce !== null ? swapNonce - approvalNonce : null,
                    swapMined: sellsSince(sc, fromSubmit).some((s) => s.route === 'public' && sc.node.isMined(s.hash)),
                    exitResult: result ?? null,
                    buyRow: buyRow(sc)?.status ?? null,
                },
                expectedPlain: 'After the fallback approval is mined, the fallback swap is signed on the next nonce, mines, and the position is sold.',
                actualPlain:
                    "The swap was signed on the approval's own nonce (ethers answered the second 'pending' nonce read from its 250 ms request cache); the node refused it as nonce too low and the exit failed with the position held.",
            });
        },
    );
});
