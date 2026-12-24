// test/realpath/triage/AUD-EXIT-039.test.ts
// Phase 24 plan 24-27 Task 6 (AUD-EXIT-039, 24-REVIEW.md WR-14): ensureApproval treats a taken-over reset-to-zero
// approval as approved.
//
// The sites: src/utils/privateApproval.ts approvePrivatelyLocked, on a public-only chain (the passthrough strategy),
// settles the reset-first leg approve(spender, 0) here (settleUnderLock, kind 'approval'); a queued anti-rug op of
// another position takes that nonce over (D-57) and the leg returns preempted-by-antirug (`if (zero.kind !==
// 'approved') return zero`). src/exitEngine.ts ensureApproval handles only 'sent-public' and returns true for any
// other result, so the exit marks its approval signed and goes on to sign a sell over an allowance it never set.
// On a real router that sell fails (transferFrom over the short allowance), after a wasted private leg, and the
// exit is counted as a failed exit; D-57 says a takeover cancel is not one.
//
// Proof on the real path, claim reset-leg-preempted-read-as-approved, on Base (passthrough): the scenario's V3 token
// T bought, mined and armed (fixtures/AUD-TX-036-takeover.ts heldT), its router allowance left at 1 raw unit (short
// and non-zero: a token with a leftover allowance; the allowance is otherwise replayed from the wallet's mined
// approvals and sells, as fixtures/AUD-EXIT-001-sell-path.ts does), and T's direct approval does not estimate (the
// USDT pattern: one eth_estimateGas of approve on T fails). A second token U is sniped, mined and armed (heldU). T's
// routine stop-loss exit (executeFullSell) resets T's allowance first: its approve(router, 0) is sent and held
// unmined; then U's anti-rug exit is dispatched through the real src/anti-rug/exitTrigger.ts and takes the settling
// nonce over. The chain is driven until both exits return. Correct: T's exit is cancelled as preempted by the
// anti-rug op (exit.preempted-by-antirug, uncounted), and no sell of T is signed over the short allowance. (The fake
// router does not check allowances, so today's sell over the short allowance mines here; on a real router it reverts.)
//
// Converted to fixedBug with the fix: ensureApproval throws ExitPreemptedByAntiRug('approval') on a
// preempted-by-antirug result, so the exit takes the takeover-cancel path (uncounted, the position kept armed).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { exitStatusOf } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { ERC20, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, senderOf } from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

describe('AUD-EXIT-039: ensureApproval reads a reset-to-zero approval taken over by an anti-rug op as approved', () => {
    it(
        "reset-leg-preempted-read-as-approved: the reset-first approve(router, 0) of a routine exit is taken over by another position's anti-rug exit, and the exit goes on to sign its sell over the short allowance",
        { timeout: 300_000 },
        async (ctx) => {
            const { sc, tradeId: tTradeId } = await heldT('base');
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const { u, tradeId: uTradeId } = await heldU(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const router = sellRouterOf(sc);
            const mined = () =>
                node.submitted.filter((s) => senderOf(s) === wallet && node.statusOf(s.hash) === 'mined').sort((a, b) => a.tx.nonce - b.tx.nonce);
            // T's router allowance: 1 raw unit left over, then replayed from the wallet's mined approvals and sells.
            node.setRead(sc.token, 'allowance(address,address)', ({ args }) => {
                if (String(args[0]).toLowerCase() !== wallet || getAddress(String(args[1])) !== router) return encodeResult(['uint256'], [0n]);
                let allowance = 1n;
                for (const s of mined()) {
                    if (s.tx.to && getAddress(s.tx.to) === getAddress(sc.token) && s.tx.data.slice(0, 10) === APPROVE) {
                        allowance = ERC20.decodeFunctionData('approve', s.tx.data)[1] as bigint;
                        continue;
                    }
                    const d = decodeSellRaw(s.raw, router, sc.token);
                    if (d) allowance = allowance > d.amountIn ? allowance - d.amountIn : 0n;
                }
                return encodeResult(['uint256'], [allowance]);
            });
            // T's direct approval does not estimate (the USDT pattern), so the exit resets the allowance to 0 first.
            node.failNext('eth_estimateGas', { to: sc.token, selector: 'approve(address,uint256)', times: 1 });

            const fromLog = recordedLogs().length;
            const from = node.submitted.length;
            const isTApprove = (s: { tx: { to?: string | null; data: string } }): boolean =>
                s.tx.to !== null && s.tx.to !== undefined && getAddress(s.tx.to) === getAddress(sc.token) && s.tx.data.slice(0, 10) === APPROVE;
            const zeroOf = () =>
                node.submitted
                    .slice(from)
                    .find((s) => senderOf(s) === wallet && isTApprove(s) && (ERC20.decodeFunctionData('approve', s.tx.data)[1] as bigint) === 0n);
            const tSells = () => node.submitted.slice(from).filter((s) => senderOf(s) === wallet && decodeSellRaw(s.raw, router, sc.token) !== null);
            let tResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId: tTradeId }, 'triage AUD-EXIT-039')
                .then(
                    (v) => (tResult = v),
                    () => (tResult = 'threw'),
                );
            const held = new Set<string>();
            await driveWallet(sc, { forMs: 60_000, held, until: () => zeroOf() !== undefined || tResult !== undefined, holdIf: (s) => s === zeroOf() });
            const zero = zeroOf();
            if (!zero) throw new Error(`setup: T's exit sent no reset-to-zero approval (exit result ${String(tResult)})`);
            held.add(zero.hash);
            await driveWallet(sc, { forMs: 4_000, held });
            // U's anti-rug exit queues behind T's settling reset approval and takes its nonce over.
            const d = await dispatchExit(sc, u.dex, u.token, null, uTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => d.settled() && tResult !== undefined });
            // Precondition: the anti-rug op took the reset approval's nonce over.
            expect(node.statusOf(zero.hash)).not.toBe('mined');
            expect(opEntries('tx.preempted.antirug', fromLog).length + opEntries('approval.preempted-by-antirug', fromLog).length).toBeGreaterThanOrEqual(1);

            // closes-finding: AUD-EXIT-039
            fixedBug(ctx, 'AUD-EXIT-039', {
                claim: 'reset-leg-preempted-read-as-approved',
                correct: { exitPreempted: true, sellsSigned: 0, failureCount: 0 },
                actual: {
                    exitPreempted: opEntries('exit.preempted-by-antirug', fromLog).some((e) => String(e.token).toLowerCase() === sc.token.toLowerCase()),
                    sellsSigned: tSells().length,
                    failureCount: exitStatusOf(sc, tTradeId)?.exit_failure_count ?? 0,
                },
            });
            // The cancelled exit kept T held and armed; U's anti-rug exit sold U.
            expect(tResult).toBe(false);
            expect(d.result()).toBe(true);
        },
    );
});
