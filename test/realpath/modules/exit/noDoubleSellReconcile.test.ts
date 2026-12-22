// test/realpath/modules/exit/noDoubleSellReconcile.test.ts
// Phase 28 plan 28-17 (TEST-06, D-07, D-08): the no-double-sell guard (CR-02, NF-01) on the real path. Rewritten from
// test/unit/exitEngine/noDoubleSellReconcile.test.ts, which faked ethers, the database, the exit manager, the nonce
// authority, the reconciliation (a spy that chose the guard's outcome), the receipt decoder and the settle helper,
// and imported the exit engine cold in its first test body (the Phase 23 deferred cold-import item; nothing here
// imports a module cold: the running graph's executeFullSell is used).
//
// CR-02: the guard reconciles the transaction the strategy actually broadcast (its hash and nonce), never a local
// pre-sign. NF-01: an inconclusive private inclusion sends no public fallback and keeps a still-held position
// monitored. Each case runs the real executeFullSell on a real ETH V2 position, bought and armed by the running
// bot; the private sell is a real Flashbots bundle to the FakeNode, whose receipt index lags (hideReceipt).
//
// Covered elsewhere (D-09; 28-PRUNE-LIST.md): the old routine "inconclusive reconcile fails safe" case by
// test/realpath/modules/exit/failedExitBalanceTruth.test.ts (private inclusion inconclusive with the position held).
// The old "the guard reconciles the broadcast hash H" case is merged into both cases below: each checks that the
// hash (and nonce) the guard reconciled is the one sell the relay received.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { encodeResult } from '../../harness/chain.ts';
import { MaxUint256 } from 'ethers';
import { must } from '../../../helpers/must.ts';

type Reason = 'trailing-stop' | 'stop-loss' | 'anti-rug';

async function armed(overrides?: Record<string, string>): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return { sc, pos };
}

function startSell(sc: Scenario, tradeId: number, reason: Reason): { done: () => boolean; result: () => boolean | 'threw' | undefined } {
    let value: boolean | 'threw' | undefined;
    sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, reason, { kind: 'trade', tradeId }, `no double sell ${reason}`).then(
        (v) => (value = v),
        () => (value = 'threw'),
    );
    return { done: () => value !== undefined, result: () => value };
}

describe('the no-double-sell guard on the real path (CR-02, NF-01)', () => {
    it(
        'two concurrent exits and a private sell the guard finds landed late: one signed sell (the broadcast one the guard reconciled), no public fallback, the second exit refused',
        { timeout: 120_000 },
        async () => {
            // A 12 s confirm window: the escalation gives up while the bundle's last target block is still ahead.
            const { sc, pos } = await armed({ MEV_CONFIRM_WINDOW_MS: '12000' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            // Two sell triggers of the position at once.
            const first = startSell(sc, pos.tradeId, 'stop-loss');
            const second = startSell(sc, pos.tradeId, 'trailing-stop');
            // The sell bundle lands at its target block, but the node's receipt index lags, so the strategy reads its
            // nonce used by "another" transaction and gives up.
            let hidden: string | null = null;
            await driveChain(sc, {
                mode: 'land',
                what: 'the private escalation giving up',
                until: () => {
                    const s = sellsSince(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 1_000);
                    }
                    return opLogged('exit.private.not-landed', fromLog);
                },
            });
            const landed = must(hidden as string | null, 'the landed private sell');
            // While the guard reconciles, the receipt index catches up.
            sc.node.hideReceipt(landed, 1);
            await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [landed] });
            await driveChain(sc, { mode: 'land', until: () => first.done() && second.done(), what: 'both exits ending' });

            expect(first.result()).toBe(true);
            expect(second.result()).toBe(false);
            expect(opEntries('exit.sell-lock.held', fromLog).map((e) => [e.reason, e.holder])).toEqual([['trailing-stop', 'stop-loss']]);
            // One signed sell: the private bundle, mined; nothing public.
            expect(sellsSince(sc, fromSubmit).map((s) => [s.hash, s.route, sc.node.isMined(s.hash)])).toEqual([[landed, 'bundle', true]]);
            // The guard reconciled that broadcast transaction and found it landed late.
            expect(opEntries('exit.fallback.aborted.late-land', fromLog).map((e) => e.txHash)).toEqual([landed]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'an anti-rug exit whose private inclusion is inconclusive (its nonce used, no receipt) sends no public fallback and keeps the held position monitored, failed-held and registered',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            // The sale mines but moves no token (the wallet keeps every token), and the node never shows its receipt.
            const w = sc.wallet.address.toLowerCase();
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                return encodeResult(['uint256'], [who === w ? pos.bought : 0n]);
            });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            let hidden: string | null = null;
            const sell = startSell(sc, pos.tradeId, 'anti-rug');
            await driveChain(sc, {
                mode: 'land',
                what: 'the anti-rug exit ending',
                until: () => {
                    const s = sellsSince(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 100_000);
                    }
                    return sell.done();
                },
            });

            expect(sell.result()).toBe(false);
            const sells = sellsSince(sc, fromSubmit);
            expect(sells.map((s) => s.route)).toEqual(['bundle']);
            const broadcast = must(sells[0], 'the broadcast private sell');
            // The guard reconciled the broadcast transaction: its hash and nonce.
            expect(opEntries('exit.fallback.failsafe.inconclusive', fromLog).map((e) => [e.signedTxHash, e.submittedNonce])).toEqual([
                [broadcast.hash, broadcast.tx.nonce],
            ]);
            expect(opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount])).toEqual([['private-inconclusive', 1]]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            expect(sc.graph.registry.getRegisteredPositions(sc.chain).map((r) => r.tradeId)).toContain(pos.tradeId);
        },
    );
});
