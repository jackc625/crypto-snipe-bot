// test/realpath/triage/AUD-EXIT-041.test.ts
// Phase 24 plan 24-27 Task 6 (AUD-EXIT-041, 24-REVIEW.md WR-16): the D-57 takeover approval skips the reset-first rule.
//
// The site: src/utils/privateApproval.ts approvePrivatelyLocked. With a takeover grant (an exit's approval wrap queued
// behind a settling public transaction of the wallet) it signs approve(spender, amount) on the lent nonce before the
// AUD-EXIT-024 reset-first logic runs. For a token that refuses an approval over a non-zero allowance (the USDT
// pattern) holding a short non-zero allowance, that approval reverts on chain: the lent nonce is spent on nothing,
// the stuck transaction was cancelled for nothing, and the anti-rug sell that follows has no allowance.
//
// Proof on the real path, claim takeover-approval-skips-reset-first, on Base (passthrough;
// fixtures/AUD-TX-036-takeover.ts heldTAndSettlingU): the scenario's V3 token T bought, mined and armed, its sell side
// installed; a second token U launched and its snipe buy accepted by the node and held unmined (the settling
// transaction). T's router allowance is 1 raw unit left over, then replayed from the wallet's mined approvals and
// sells (as fixtures/AUD-EXIT-001-sell-path.ts does), and T refuses approve(spender, x) for x > 0 while the
// allowance is non-zero (its read reverts, so the node's estimate and its mining revert too, harness WR-01). T's
// anti-rug exit is dispatched through the real src/anti-rug/exitTrigger.ts; its approval wrap is lent U's settling
// nonce. The chain is driven until the dispatch returns. Correct: the lent nonce carries approve(router, 0), the
// next nonce approve(router, amount), and T's anti-rug sell mines; no approval of T reverts. Today the takeover tries
// approve(router, amount) on the lent nonce; the passthrough strategy's pre-send simulation reverts it, so nothing
// is sent, the nonce comes back unused and the anti-rug exit fails (a relay without that simulation would spend the
// lent nonce on a reverting approval).
//
// Converted to fixedBug with the fix: approvePrivatelyLocked applies the reset-first rule on the lent nonce: the
// direct approval is estimated over a short non-zero allowance, and when it does not estimate the lent nonce carries
// approve(spender, 0) and approve(spender, amount) follows on the next nonce.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { buyRow, ERC20, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { TAKEOVER_WINDOW_MS, dispatchAntiRug, driveBlocks, heldTAndSettlingU, senderOf, walletAccepted } from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

describe('AUD-EXIT-041: a takeover approval over a short non-zero allowance skips the reset to 0', () => {
    it(
        'takeover-approval-skips-reset-first: an anti-rug exit lent a settling nonce signs approve(router, amount) there over a short non-zero allowance of a USDT-pattern token',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldTAndSettlingU('base');
            const { sc } = w;
            const { node } = sc;
            const wallet = sc.wallet.address.toLowerCase();
            const router = sellRouterOf(sc);
            const isTApprove = (s: { tx: { to?: string | null; data: string } }): boolean =>
                s.tx.to != null && getAddress(s.tx.to) === getAddress(sc.token) && s.tx.data.slice(0, 10) === APPROVE;
            const mined = () =>
                node.submitted.filter((s) => senderOf(s) === wallet && node.statusOf(s.hash) === 'mined').sort((a, b) => a.tx.nonce - b.tx.nonce);
            const allowance = (): bigint => {
                let a = 1n;
                for (const s of mined()) {
                    if (isTApprove(s)) {
                        if (node.succeeded(s.hash)) a = ERC20.decodeFunctionData('approve', s.tx.data)[1] as bigint;
                        continue;
                    }
                    const d = decodeSellRaw(s.raw, router, sc.token);
                    if (d && node.succeeded(s.hash)) a = a > d.amountIn ? a - d.amountIn : 0n;
                }
                return a;
            };
            node.setRead(sc.token, 'allowance(address,address)', ({ args }) =>
                encodeResult(['uint256'], [String(args[0]).toLowerCase() === wallet && getAddress(String(args[1])) === router ? allowance() : 0n]),
            );
            // The USDT pattern: approve(spender, x > 0) reverts while the allowance is non-zero.
            node.setRead(sc.token, 'approve(address,uint256)', ({ args }) =>
                (args[1] as bigint) > 0n && allowance() > 0n ? revertReason('approve from non-zero to non-zero allowance') : encodeResult(['bool'], [true]),
            );
            await driveBlocks(sc, { forMs: 5_000, held: w.held });
            const fromLog = recordedLogs().length;
            const d = await dispatchAntiRug(w);
            await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(sc, w.held).length === 0 });

            const tApprovals = node.submitted.slice(d.from).filter((s) => senderOf(s) === wallet && isTApprove(s));
            const onLent = tApprovals.filter((s) => s.tx.nonce === w.stuckNonce);
            // Takes undefined so the proof's onLent[0] (read after its length check) needs no unchecked index.
            const amountOf = (s: { tx: { data: string } } | undefined): bigint =>
                ERC20.decodeFunctionData('approve', must(s, 'the approval').tx.data)[1] as bigint;
            // Precondition: T's approval wrap was lent U's settling nonce.
            expect(opEntries('tx.takeover.lend', fromLog).length).toBeGreaterThanOrEqual(1);

            // closes-finding: AUD-EXIT-041
            fixedBug(ctx, 'AUD-EXIT-041', {
                claim: 'takeover-approval-skips-reset-first',
                correct: { lentNonceApproves: 'zero', amountOnNextNonce: true, approvalsReverted: 0, sold: true },
                actual: {
                    lentNonceApproves: onLent.length === 0 ? 'none' : amountOf(onLent[0]) === 0n ? 'zero' : 'amount',
                    amountOnNextNonce: tApprovals.some((s) => s.tx.nonce === w.stuckNonce + 1 && amountOf(s) > 0n && node.succeeded(s.hash)),
                    approvalsReverted: tApprovals.filter((s) => node.statusOf(s.hash) === 'mined' && !node.succeeded(s.hash)).length,
                    sold: buyRow(sc)?.status === 'sold',
                },
            });
            expect(d.result()).toBe(true);
        },
    );
});
